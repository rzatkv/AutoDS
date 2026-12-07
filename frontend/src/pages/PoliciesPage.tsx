import { apiDelete, apiGet, apiPatch, apiPost } from '../api'
import { ConfirmDialog, Modal } from '../components/Modal'
import { StatusPill, useLiveQuery } from '../components/widgets'
import { useApp } from '../context'
import { t, type Lang, type TranslationKey } from '../i18n'
import { type ServiceItem } from '../domain'
import { type Row } from './shared'
import { EmptyState, LoadState, PageIntro } from './shared'
import { useState } from 'react'
import { Pencil, Plus, Trash2 } from 'lucide-react'

/** User-facing labels for action codes and channels: the stored
 * code is never shown raw. Unknown codes fall back to the code
 * itself so a new backend value still renders. */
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
const CHANNEL_LABEL: Record<string, TranslationKey> = {
  email: 'channelEmail', sms: 'channelSms', telegram: 'channelTelegram', webhook: 'channelWebhook',
}
function channelLabel(value: unknown, lang: Lang): string {
  if (typeof value !== 'string' || !value) return '—'
  const key = CHANNEL_LABEL[value]
  return key ? t(lang, key) : value
}

/** Policy actions the backend accepts (POLICY_ACTIONS in
 * api_serializers_phase3.py). */
const POLICY_ACTIONS = ['throttle', 'block_internet', 'shutdown_interface', 'custom'] as const

type PolicyEditForm = { name: string; action: string; trigger: string; templateVersion: string; releaseTemplateVersion: string; isActive: boolean }

function emptyPolicyEditForm(): PolicyEditForm {
  return { name: '', action: 'throttle', trigger: '80', templateVersion: '', releaseTemplateVersion: '', isActive: true }
}

function policyEditFormOf(row: Row): PolicyEditForm {
  return {
    name: String(row.name ?? ''), action: String(row.action ?? 'throttle'),
    trigger: String(row.quota_percent_trigger ?? 100),
    templateVersion: row.template_version_id !== undefined && row.template_version_id !== null
      ? String(row.template_version_id) : '',
    // Core spec (user, 2026-12-01): the PAIRED release action — the
    // template version whose shell undoes this policy's limiting action.
    releaseTemplateVersion: row.release_template_version_id !== undefined && row.release_template_version_id !== null
      ? String(row.release_template_version_id) : '',
    isActive: row.is_active === true,
  }
}

/** Release-shell options: one entry per template version (the real
 * backend returns versions:[{id, version, status}]; the canned layer
 * returns flat templates, where the template id is the version-id
 * proxy). Approved versions only — a release shell runs on a live
 * device, like any executed shell. */
type TemplateVersionOption = { id: number; label: string }
function releaseOptions(templates: Array<Record<string, unknown>>): TemplateVersionOption[] {
  const options: TemplateVersionOption[] = []
  for (const template of templates) {
    const versions = template.versions as Array<Record<string, unknown>> | undefined
    if (Array.isArray(versions) && versions.length > 0) {
      for (const version of versions) {
        if (version.status !== undefined && version.status !== 'approved') continue
        const id = Number(version.id)
        if (id) options.push({ id, label: `${String(template.name)} v${String(version.version ?? '')}` })
      }
    } else {
      const id = Number(template.id)
      if (id && template.status !== 'draft') {
        options.push({ id, label: `${String(template.name)}${template.version !== undefined ? ` v${String(template.version)}` : ''}` })
      }
    }
  }
  return options
}


type PolicyStepRow = {
  id: number; step_order: number; kind: string; channel: string | null
  template_version_id: number | null; params: Record<string, unknown> | null; is_active: boolean
}

type AssignmentRow = {
  id: number; policy_id: number; scope: string; scope_id: string; action?: string; priority?: number
}

type ScopeKind = 'product_group' | 'service' | 'user_group' | 'user'

/** The brief's scopes map onto the backend's POLICY_SCOPES: a product
 * group is a service_profile, a user group is a customer_group, a
 * single user is a customer. */
const BACKEND_SCOPE: Record<ScopeKind, string> = {
  product_group: 'service_profile', service: 'service',
  user_group: 'customer_group', user: 'customer',
}
/** Backend scopes back to the brief's scopes, for the table labels. */
const DISPLAY_SCOPE: Record<string, ScopeKind> = {
  service_profile: 'product_group', service: 'service',
  customer_group: 'user_group', customer: 'user',
  product_group: 'product_group', user_group: 'user_group', user: 'user',
}

export function PoliciesPage() {
  const { lang } = useApp()
  const { data, loading, error, retry } = useLiveQuery<{ policies: Row[] }>('/policies', { policies: [] })
  // Release-shell options for the policy edit form (core spec):
  // template versions from GET /command-templates.
  const templatesQuery = useLiveQuery<{ templates: Array<Record<string, unknown>> }>('/command-templates', { templates: [] })
  const [notice, setNotice] = useState<string | null>(null)
  const [disabled, setDisabled] = useState(false)
  const [disableOpen, setDisableOpen] = useState(false)
  const [selected, setSelected] = useState<Row | null>(null)
  // Round 3 item 3 clarification: full policy CRUD on this page too —
  // edit (PATCH /policies/<id>/update), enable/disable (POST
  // /policies/<id>/toggle) and delete with a confirm step (DELETE
  // /policies/<id>/delete). Core spec (2026-12-01): the edit form
  // carries the PAIRED release-action selector
  // (release_template_version_id) — the shell that undoes this
  // policy's limiting action.
  const [editing, setEditing] = useState<Row | null>(null)
  const [editForm, setEditForm] = useState<PolicyEditForm>(emptyPolicyEditForm())
  const [deleteTarget, setDeleteTarget] = useState<Row | null>(null)
  async function togglePolicy(row: Row) {
    const id = typeof row.id === 'number' ? row.id : Number(row.id)
    if (!id) return
    setNotice(null)
    try {
      await apiPost(`/policies/${id}/toggle`, { is_active: row.is_active !== true })
      setNotice(t(lang, 'policyUpdated'))
      retry()
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err))
    }
  }
  async function deletePolicy(row: Row) {
    const id = typeof row.id === 'number' ? row.id : Number(row.id)
    if (!id) return
    setNotice(null)
    try {
      await apiDelete(`/policies/${id}/delete`)
      setNotice(t(lang, 'policyDeleted'))
      if (selected && String(selected.id) === String(id)) closeDetail()
      retry()
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err))
    }
  }
  // Exhaustion actions (2026-11-29): each policy carries an ordered,
  // configurable list of steps — notify / throttle / shell / suspend —
  // that run when a service's traffic runs out.
  const selectedId = typeof selected?.id === 'number' ? selected.id : 0
  const steps = useLiveQuery<{ steps: PolicyStepRow[] }>(
    selectedId === 0 ? '' : `/policies/${selectedId}/steps`, { steps: [] },
  )
  const [stepKind, setStepKind] = useState('notify')
  const [stepChannel, setStepChannel] = useState('email')
  const [stepTemplate, setStepTemplate] = useState('')
  // Assignments (dedup-ux round §10): the policy's exhaustion action
  // applied at product_group | service | user_group | user scope.
  // Precedence is preserved: service > group > inherited.
  // The backend has no /assignments list endpoint — GET /policies/<id>
  // (policy_view) carries the assignments array.
  const assignments = useLiveQuery<{ assignments?: AssignmentRow[] }>(
    selectedId === 0 ? '' : `/policies/${selectedId}`, { assignments: [] },
  )
  const assignmentRows = assignments.data.assignments ?? []
  const [assignScope, setAssignScope] = useState<ScopeKind>('service')
  const [assignScopeId, setAssignScopeId] = useState('')
  const [assigned, setAssigned] = useState(false)
  const groups = useLiveQuery<{ groups: Array<{ id: number; name: string }> }>(
    '/service-groups', { groups: [] },
  )
  const services = useLiveQuery<{ services?: ServiceItem[]; data?: ServiceItem[] }>('/services', { services: [] })
  const serviceOptions = services.data.services ?? services.data.data ?? []
  const customers = useLiveQuery<{ customers: Array<{ id: number; display_name: string; email: string }> }>(
    '/customers', { customers: [] },
  )
  // Effective action for one service, on demand.
  const [checkServiceId, setCheckServiceId] = useState('')
  const [effective, setEffective] = useState<{
    level: string; action: string | null; scope: string | null
    policy: { id: number; name: string; action: string } | null
    steps: Array<{ id: number; step_order: number; kind: string }>
  } | null>(null)
  const levelKey: Record<string, 'levelService' | 'levelGroup' | 'levelInherited' | 'levelNone'> = {
    service: 'levelService', group: 'levelGroup', inherited: 'levelInherited', none: 'levelNone',
  }

  /** Closing the policy modal clears the selection — and the
   * assignment/effective results with it, so a stale answer never
   * shows for the next policy. */
  function closeDetail() {
    setSelected(null)
    setAssigned(false)
    setEffective(null)
  }
  async function addStep() {
    if (!selectedId) return
    setNotice(null)
    try {
      await apiPost(`/policies/${selectedId}/steps/create`, {
        kind: stepKind,
        channel: stepKind === 'notify' ? stepChannel : null,
        template_version_id: stepKind === 'shell' && stepTemplate ? Number(stepTemplate) : null,
      })
      steps.retry()
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err))
    }
  }
  async function deleteStep(stepId: number) {
    if (!selectedId) return
    setNotice(null)
    try {
      await apiDelete(`/policies/${selectedId}/steps/${stepId}/delete`)
      steps.retry()
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err))
    }
  }
  async function addAssignment() {
    if (!selectedId || !assignScopeId) return
    setNotice(null)
    setAssigned(false)
    try {
      // POST /policies/<id>/assign {scope, scope_id, priority}: the
      // policy in the path IS the action, so no action field is sent.
      // scope_id is an integer on the backend (the canned user_group
      // role names are not valid ids there).
      await apiPost(`/policies/${selectedId}/assign`, {
        scope: BACKEND_SCOPE[assignScope], scope_id: Number(assignScopeId), priority: 50,
      })
      setAssigned(true)
      assignments.retry()
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err))
    }
  }
  async function checkEffective() {
    if (!checkServiceId) return
    setNotice(null)
    try {
      const result = await apiGet<{
        level: string; action?: string | null; scope?: string | null
        policy: { id?: number; policy_id?: number; name: string; action: string; scope?: string } | null
        steps: Array<{ id: number; step_order: number; kind: string }>
      }>(`/services/${checkServiceId}/effective-action`)
      // The backend returns the flat {level, policy, steps} shape with
      // policy.policy_id (not id) and no top-level action/scope.
      const raw = result.data
      const policy = raw.policy === null ? null : {
        id: raw.policy.policy_id ?? raw.policy.id ?? 0,
        name: raw.policy.name, action: raw.policy.action,
      }
      setEffective({
        level: raw.level,
        action: raw.action ?? raw.policy?.action ?? null,
        scope: raw.scope ?? raw.policy?.scope ?? null,
        policy,
        steps: raw.steps,
      })
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err))
    }
  }
  function scopeIdOptions() {
    if (assignScope === 'product_group') {
      return groups.data.groups.map((g) => ({ value: String(g.id), label: g.name }))
    }
    if (assignScope === 'service') {
      return serviceOptions.map((s) => ({ value: String(s.id), label: s.public_id }))
    }
    if (assignScope === 'user') {
      return customers.data.customers.map((c) => ({ value: String(c.id), label: `${c.display_name} (${c.email})` }))
    }
    // user_group: no list endpoint yet — the canned roles are the groups.
    return [
      { value: 'super_admin', label: t(lang, 'roleSuperAdmin') },
      { value: 'operator', label: t(lang, 'roleOperator') },
      { value: 'viewer', label: t(lang, 'roleViewer') },
    ]
  }
  const scopeLabel: Record<ScopeKind, 'scopeProductGroup' | 'scopeService' | 'scopeUserGroup' | 'scopeUser'> = {
    product_group: 'scopeProductGroup', service: 'scopeService',
    user_group: 'scopeUserGroup', user: 'scopeUser',
  }
  return (
    <>
      <PageIntro title={t(lang, 'policies')} />
      <div className="col-span-full">
        <LoadState loading={loading} error={error} onRetry={retry} />
        {!loading && !error && (
          data.policies.length === 0 ? (
            <EmptyState testId="policies-table-empty" />
          ) : (
            // Explicit columns with Persian labels: the shared DataTable
            // rendered the raw API keys (id, quota_percent_trigger,
            // is_active) and literal true/false as the headers and
            // values — programmer field names, not a user-facing table.
            <div className="table-wrap">
              <table data-testid="policies-table">
                <thead>
                  <tr>
                    <th scope="col">{t(lang, 'name')}</th>
                    <th scope="col">{t(lang, 'action')}</th>
                    <th scope="col">{t(lang, 'threshold')}</th>
                    <th scope="col">{t(lang, 'status')}</th>
                    <th scope="col"><span className="sr-only">{t(lang, 'details')}</span></th>
                  </tr>
                </thead>
                <tbody>
                  {data.policies.map((row) => (
                    <tr key={String(row.id)} onClick={() => setSelected(row)} className="table-row-clickable">
                      <td>{String(row.name ?? '—')}</td>
                      <td>{actionLabel(row.action, lang)}</td>
                      <td>{row.quota_percent_trigger !== undefined ? `${String(row.quota_percent_trigger)}%` : '—'}</td>
                      <td>
                        <StatusPill
                          status={row.is_active === true ? 'active' : 'suspended'}
                          label={t(lang, row.is_active === true ? 'enabled' : 'disable')}
                        />
                      </td>
                      <td className="actions-cell">
                        <button type="button" data-testid={`policy-edit-${String(row.id)}`}
                          onClick={(event) => { event.stopPropagation(); setEditForm(policyEditFormOf(row)); setEditing(row) }}
                          className="btn-ghost btn-compact"><Pencil size={16} aria-hidden="true" />{t(lang, 'edit')}</button>
                        <button type="button" data-testid={`policy-toggle-${String(row.id)}`}
                          onClick={(event) => { event.stopPropagation(); togglePolicy(row) }}
                          className="btn-ghost btn-compact">
                          {t(lang, row.is_active === true ? 'disable' : 'enable')}
                        </button>
                        <button type="button" data-testid={`policy-delete-${String(row.id)}`}
                          onClick={(event) => { event.stopPropagation(); setDeleteTarget(row) }}
                          className="btn-ghost btn-compact"><Trash2 size={16} aria-hidden="true" />{t(lang, 'delete')}</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        )}
        <button data-testid="policy-toggle" type="button"
          onClick={() => setDisableOpen(true)}
          disabled={data.policies.length === 0}
          className="btn-ghost mt-3">{t(lang, 'disable')}</button>
        {disabled && <p data-testid="policy-disabled" className="success-message">{t(lang, 'disabledDone')}</p>}
        {notice && <p data-testid="policy-error" role="alert" className="error-message">{t(lang, 'loadError')}: {notice}</p>}
      </div>
      {/* Popups round (user, 2026-11-30): the selected policy's
          working panel (steps + assignments + effective check) opens
          as ONE portaled modal — the old design showed the same
          panels inline under the table AND a separate raw-row popup
          on top of them. The raw row fields stay at the top of the
          modal as a stat list. */}
      {selected && (
        <Modal title={String(selected.name)} onClose={closeDetail} testId="policy-detail-modal">
          {/* Labeled fields, not the raw API keys the old generic
              stat list showed (id, quota_percent_trigger, ...). */}
          <dl className="stat-list">
            <div className="stat-row">
              <dt>{t(lang, 'name')}</dt>
              <dd className="key-cell">{String(selected.name ?? '—')}</dd>
            </div>
            <div className="stat-row">
              <dt>{t(lang, 'action')}</dt>
              <dd>{actionLabel(selected.action, lang)}</dd>
            </div>
            <div className="stat-row">
              <dt>{t(lang, 'threshold')}</dt>
              <dd>{selected.quota_percent_trigger !== undefined ? `${String(selected.quota_percent_trigger)}%` : '—'}</dd>
            </div>
            <div className="stat-row">
              <dt>{t(lang, 'status')}</dt>
              <dd>
                <StatusPill
                  status={selected.is_active === true ? 'active' : 'suspended'}
                  label={t(lang, selected.is_active === true ? 'enabled' : 'disable')}
                />
              </dd>
            </div>
          </dl>
          <h3 className="chart-title">{t(lang, 'exhaustionActions')}</h3>
          <LoadState loading={steps.loading} error={steps.error} onRetry={steps.retry} />
          {!steps.loading && !steps.error && (
            steps.data.steps.length === 0 ? (
              <EmptyState testId="policy-steps-empty" />
            ) : (
              <div className="table-wrap">
                <table data-testid="policy-steps-table">
                  <thead>
                    <tr>
                      <th scope="col">{t(lang, 'stepOrder')}</th>
                      <th scope="col">{t(lang, 'stepKind')}</th>
                      <th scope="col">{t(lang, 'stepChannel')}</th>
                      <th scope="col"><span className="sr-only">{t(lang, 'details')}</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {steps.data.steps.map((step) => (
                      <tr key={step.id}>
                        <td>{step.step_order}</td>
                        <td>{actionLabel(step.kind, lang)}</td>
                        <td>{channelLabel(step.channel, lang)}</td>
                        <td>
                          <button type="button" data-testid={`step-delete-${step.id}`}
                            onClick={() => deleteStep(step.id)}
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
            <select data-testid="step-kind" value={stepKind}
              onChange={(event) => setStepKind(event.target.value)}
              aria-label={t(lang, 'stepKind')}>
              {(['notify', 'throttle', 'shell', 'suspend'] as const).map((value) => (
                <option key={value} value={value}>{actionLabel(value, lang)}</option>
              ))}
            </select>
            {stepKind === 'notify' && (
              <select data-testid="step-channel" value={stepChannel}
                onChange={(event) => setStepChannel(event.target.value)}
                aria-label={t(lang, 'stepChannel')}>
                {(['email', 'sms', 'telegram', 'webhook'] as const).map((value) => (
                  <option key={value} value={value}>{channelLabel(value, lang)}</option>
                ))}
              </select>
            )}
            {stepKind === 'shell' && (
              <input data-testid="step-template" value={stepTemplate}
                onChange={(event) => setStepTemplate(event.target.value)}
                inputMode="numeric" placeholder={t(lang, 'templateVersionIdPlaceholder')}
                aria-label={t(lang, 'version')} />
            )}
            <button data-testid="step-add" type="button" onClick={addStep}
              className="btn-primary"><Plus size={16} aria-hidden="true" />{t(lang, 'addStep')}</button>
          </div>
          <h3 className="chart-title">{t(lang, 'assignments')}</h3>
          <p className="settings-meta">{t(lang, 'precedenceNote')}</p>
          <LoadState loading={assignments.loading} error={assignments.error} onRetry={assignments.retry} />
          {!assignments.loading && !assignments.error && (
            assignmentRows.length === 0 ? (
              <EmptyState testId="policy-assignments-empty" />
            ) : (
              <div className="table-wrap">
                <table data-testid="policy-assignments-table">
                  <thead>
                    <tr>
                      <th scope="col">{t(lang, 'scope')}</th>
                      <th scope="col">{t(lang, 'scopeId')}</th>
                      <th scope="col">{t(lang, 'action')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {assignmentRows.map((assignment) => (
                      <tr key={assignment.id}>
                        <td>{t(lang, scopeLabel[DISPLAY_SCOPE[assignment.scope] ?? 'service'])}</td>
                        <td>{assignment.scope_id}</td>
                        <td>{actionLabel(assignment.action ?? selected.action, lang)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          )}
          <div className="toolbar">
            <select data-testid="assign-scope" value={assignScope}
              onChange={(event) => { setAssignScope(event.target.value as ScopeKind); setAssignScopeId('') }}
              aria-label={t(lang, 'scope')}>
              <option value="product_group">{t(lang, 'scopeProductGroup')}</option>
              <option value="service">{t(lang, 'scopeService')}</option>
              <option value="user_group">{t(lang, 'scopeUserGroup')}</option>
              <option value="user">{t(lang, 'scopeUser')}</option>
            </select>
            <select data-testid="assign-scope-id" value={assignScopeId}
              onChange={(event) => setAssignScopeId(event.target.value)}
              aria-label={t(lang, 'scopeId')}>
              <option value="">{t(lang, 'scopeId')}</option>
              {scopeIdOptions().map((option) => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </select>
            <button data-testid="assign-add" type="button" onClick={addAssignment}
              className="btn-primary">{t(lang, 'assignAction')}</button>
          </div>
          {assigned && <p data-testid="assignment-created" className="success-message">{t(lang, 'assignmentCreated')}</p>}
          <div className="toolbar">
            <select data-testid="effective-service-id" value={checkServiceId}
              onChange={(event) => setCheckServiceId(event.target.value)}
              aria-label={t(lang, 'service')}>
              <option value="">{t(lang, 'service')}</option>
              {serviceOptions.map((service) => (
                <option key={service.id} value={service.id}>{service.public_id}</option>
              ))}
            </select>
            <button data-testid="effective-check" type="button" onClick={checkEffective}
              className="btn-ghost">{t(lang, 'checkEffective')}</button>
          </div>
          {effective && (
            <p data-testid="policy-effective-action" className="settings-meta">
              {t(lang, 'effectiveAction')}: {t(lang, levelKey[effective.level] ?? 'levelNone')}
              {effective.policy ? ` — ${effective.policy.name}` : ''}
              {effective.action ? ` (${actionLabel(effective.action, lang)})` : ''}
              {effective.steps.length > 0 ? ` (${effective.steps.map((s) => actionLabel(s.kind, lang)).join(' → ')})` : ''}
            </p>
          )}
        </Modal>
      )}
      {editing && (
        <Modal title={`${t(lang, 'editPolicy')}: ${String(editing.name)}`} onClose={() => setEditing(null)} testId="policy-edit-modal">
          <form data-testid="policy-edit-form"
            onSubmit={(event) => {
              event.preventDefault()
              setNotice(null)
              const id = typeof editing.id === 'number' ? editing.id : Number(editing.id)
              apiPatch(`/policies/${id}/update`, {
                name: editForm.name, action: editForm.action,
                quota_percent_trigger: Number(editForm.trigger),
                template_version_id: editForm.templateVersion ? Number(editForm.templateVersion) : null,
                release_template_version_id: editForm.releaseTemplateVersion ? Number(editForm.releaseTemplateVersion) : null,
                is_active: editForm.isActive,
              })
                .then(() => { setNotice(t(lang, 'policyUpdated')); setEditing(null); retry() })
                .catch((err: unknown) => setNotice(err instanceof Error ? err.message : String(err)))
            }}>
            <div className="form-group">
              <label htmlFor="policy-edit-name">{t(lang, 'name')}</label>
              <input id="policy-edit-name" data-testid="policy-edit-name"
                value={editForm.name} onChange={(event) => setEditForm({ ...editForm, name: event.target.value })} required />
            </div>
            <div className="form-group">
              <label htmlFor="policy-edit-action">{t(lang, 'shellAction')}</label>
              <select id="policy-edit-action" data-testid="policy-edit-action"
                value={editForm.action} onChange={(event) => setEditForm({ ...editForm, action: event.target.value })}>
                {POLICY_ACTIONS.map((value) => <option key={value} value={value}>{actionLabel(value, lang)}</option>)}
              </select>
            </div>
            <div className="form-group">
              <label htmlFor="policy-edit-trigger">{t(lang, 'quotaTrigger')}</label>
              <input id="policy-edit-trigger" data-testid="policy-edit-trigger"
                type="number" min={1} max={100}
                value={editForm.trigger} onChange={(event) => setEditForm({ ...editForm, trigger: event.target.value })} required />
            </div>
            <div className="form-group">
              <label htmlFor="policy-edit-template-version">{t(lang, 'linkedTemplateVersion')}</label>
              <input id="policy-edit-template-version" data-testid="policy-edit-template-version"
                type="number" min={1} inputMode="numeric"
                value={editForm.templateVersion} onChange={(event) => setEditForm({ ...editForm, templateVersion: event.target.value })} />
            </div>
            <div className="form-group">
              <label htmlFor="policy-edit-release">{t(lang, 'linkedReleaseAction')}</label>
              <select id="policy-edit-release" data-testid="policy-edit-release"
                value={editForm.releaseTemplateVersion} onChange={(event) => setEditForm({ ...editForm, releaseTemplateVersion: event.target.value })}>
                <option value="">{t(lang, 'noReleaseAction')}</option>
                {releaseOptions(templatesQuery.data.templates).map((option) => (
                  <option key={option.id} value={String(option.id)}>{option.label}</option>
                ))}
              </select>
            </div>
            <div className="form-group">
              <label htmlFor="policy-edit-active">
                <input id="policy-edit-active" data-testid="policy-edit-active"
                  type="checkbox" checked={editForm.isActive}
                  onChange={(event) => setEditForm({ ...editForm, isActive: event.target.checked })} />
                {' '}{t(lang, 'active')}
              </label>
            </div>
            <div className="modal-actions">
              <button type="button" className="btn-ghost" onClick={() => setEditing(null)}>
                {t(lang, 'cancel')}
              </button>
              <button data-testid="policy-edit-submit" type="submit" className="btn-primary">
                {t(lang, 'save')}
              </button>
            </div>
          </form>
        </Modal>
      )}
      {deleteTarget && (
        <ConfirmDialog
          title={t(lang, 'delete')}
          message={`${t(lang, 'confirmDeletePolicy')} (${String(deleteTarget.name ?? '')})`}
          confirmLabel={t(lang, 'delete')}
          onCancel={() => setDeleteTarget(null)}
          onConfirm={() => { const target = deleteTarget; setDeleteTarget(null); deletePolicy(target) }}
        />
      )}
      {disableOpen && (
        <ConfirmDialog
          title={t(lang, 'disable')}
          // Name the target: the dialog used to disable the first
          // listed policy without saying which one.
          message={`${t(lang, 'confirmDisablePolicy')} (${String(data.policies[0]?.name ?? '')})`}
          confirmLabel={t(lang, 'disable')}
          onCancel={() => setDisableOpen(false)}
          onConfirm={() => {
            setDisableOpen(false)
            setNotice(null)
            // Disable the selected policy, or the first listed one when
            // none is selected; the old code hardcoded id 1.
            const targetId = selectedId || (typeof data.policies[0]?.id === 'number' ? data.policies[0].id : 0)
            if (!targetId) return
            apiPost(`/policies/${targetId}/toggle`, { is_active: false })
              .then(() => setDisabled(true))
              .catch((err: unknown) => setNotice(err instanceof Error ? err.message : String(err)))
          }}
        />
      )}
    </>
  )
}
