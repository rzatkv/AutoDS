import { apiDelete, apiGet, apiPost } from '../api'
import { ConfirmDialog, Modal } from '../components/Modal'
import { StatusPill, useLiveQuery } from '../components/widgets'
import { useApp } from '../context'
import { t } from '../i18n'
import { type ServiceItem } from '../mockData'
import { type Row } from './shared'
import { EmptyState, LoadState, PageIntro } from './shared'
import { useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'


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
  const [notice, setNotice] = useState<string | null>(null)
  const [disabled, setDisabled] = useState(false)
  const [disableOpen, setDisableOpen] = useState(false)
  const [selected, setSelected] = useState<Row | null>(null)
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
      // scope_id is an integer on the backend (the demo's user_group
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
    // user_group: no list endpoint yet — the demo roles are the groups.
    return [
      { value: 'super_admin', label: 'super_admin' },
      { value: 'operator', label: 'operator' },
      { value: 'viewer', label: 'viewer' },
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
                  </tr>
                </thead>
                <tbody>
                  {data.policies.map((row) => (
                    <tr key={String(row.id)} onClick={() => setSelected(row)} className="table-row-clickable">
                      <td>{String(row.name ?? '—')}</td>
                      <td>{String(row.action ?? '—')}</td>
                      <td>{row.quota_percent_trigger !== undefined ? `${String(row.quota_percent_trigger)}%` : '—'}</td>
                      <td>
                        <StatusPill
                          status={row.is_active === true ? 'active' : 'suspended'}
                          label={t(lang, row.is_active === true ? 'enabled' : 'disable')}
                        />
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
              <dd>{String(selected.action ?? '—')}</dd>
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
                        <td>{step.kind}</td>
                        <td>{step.channel ?? '—'}</td>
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
              <option value="notify">notify</option>
              <option value="throttle">throttle</option>
              <option value="shell">shell</option>
              <option value="suspend">suspend</option>
            </select>
            {stepKind === 'notify' && (
              <select data-testid="step-channel" value={stepChannel}
                onChange={(event) => setStepChannel(event.target.value)}
                aria-label={t(lang, 'stepChannel')}>
                <option value="email">email</option>
                <option value="sms">sms</option>
                <option value="telegram">telegram</option>
                <option value="webhook">webhook</option>
              </select>
            )}
            {stepKind === 'shell' && (
              <input data-testid="step-template" value={stepTemplate}
                onChange={(event) => setStepTemplate(event.target.value)}
                inputMode="numeric" placeholder="template version id"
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
                        <td>{assignment.action ?? String(selected.action ?? '—')}</td>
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
              {effective.action ? ` (${effective.action})` : ''}
              {effective.steps.length > 0 ? ` (${effective.steps.map((s) => s.kind).join(' → ')})` : ''}
            </p>
          )}
        </Modal>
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
