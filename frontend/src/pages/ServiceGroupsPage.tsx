import { apiDelete, apiPost, apiPut } from '../api'
import { Modal } from '../components/Modal'
import { useLiveQuery } from '../components/widgets'
import { useApp } from '../context'
import { t, type Lang, type TranslationKey } from '../i18n'
import { EmptyState, LoadState, PageIntro } from './shared'
import { basisLabel, statusLabel } from './ServicesPage'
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


type GroupRow = {
  id: number; name: string; description: string; default_policy_id: number | null
  default_policy_name: string | null; member_count: number; is_active: boolean
  action_type: string
  /** Traffic basis (round 3, 2026-12-01): the group's explicit basis. */
  traffic_basis?: 'download' | 'upload' | 'both'
}


export function ServiceGroupsPage() {
  const { lang } = useApp()
  const groups = useLiveQuery<{ groups: GroupRow[] }>('/service-groups', { groups: [] })
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const detail = useLiveQuery<{
    group: (GroupRow & {
      members: Array<{ id: number; public_id: string; package: string; status: string }>
    }) | null
  }>(selectedId === null ? '' : `/service-groups/${selectedId}`, { group: null })
  const [createOpen, setCreateOpen] = useState(false)
  const [groupName, setGroupName] = useState('')
  const [groupDesc, setGroupDesc] = useState('')
  const [groupPolicy, setGroupPolicy] = useState('')
  const [groupActionType, setGroupActionType] = useState('notify')
  const [groupBasis, setGroupBasis] = useState<'download' | 'upload' | 'both'>('both')
  // Edit popup (widgets round): same form as create, pre-filled.
  const [editOpen, setEditOpen] = useState(false)
  const [editName, setEditName] = useState('')
  const [editDesc, setEditDesc] = useState('')
  const [editPolicy, setEditPolicy] = useState('')
  const [editActionType, setEditActionType] = useState('notify')
  const [editBasis, setEditBasis] = useState<'download' | 'upload' | 'both'>('both')
  function openEdit(group: GroupRow) {
    setEditName(group.name)
    setEditDesc(group.description)
    setEditPolicy(group.default_policy_id === null ? '' : String(group.default_policy_id))
    setEditActionType(group.action_type || 'notify')
    setEditBasis(group.traffic_basis ?? 'both')
    setEditOpen(true)
  }
  const [created, setCreated] = useState(false)
  const [updated, setUpdated] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [memberServiceId, setMemberServiceId] = useState('')
  // Effective action: the first member's resolved action shows which
  // level wins — the service's own, the group's default, or inherited.
  const firstMemberId = detail.data.group?.members[0]?.id ?? 0
  const effective = useLiveQuery<{
    level: string
    policy: { id: number; name: string; action: string } | null
    steps: Array<{ id: number; step_order: number; kind: string }>
  }>(firstMemberId === 0 ? '' : `/services/${firstMemberId}/effective-action`, { level: 'none', policy: null, steps: [] })
  const levelKey: Record<string, 'levelService' | 'levelGroup' | 'levelInherited' | 'levelNone'> = {
    service: 'levelService', group: 'levelGroup', inherited: 'levelInherited', none: 'levelNone',
  }
  async function run(action: () => Promise<unknown>) {
    setNotice(null)
    try {
      await action()
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err))
    }
  }
  return (
    <>
      <PageIntro title={t(lang, 'serviceGroups')} />
      <div className="col-span-full">
        <LoadState loading={groups.loading} error={groups.error} onRetry={groups.retry} />
        {!groups.loading && !groups.error && (
          groups.data.groups.length === 0 ? (
            <EmptyState testId="groups-table-empty" />
          ) : (
            <div className="table-wrap">
              <table data-testid="groups-table">
                <thead>
                  <tr>
                    <th scope="col">{t(lang, 'groupName')}</th>
                    <th scope="col">{t(lang, 'description')}</th>
                    <th scope="col">{t(lang, 'defaultPolicy')}</th>
                    <th scope="col">{t(lang, 'serviceGroupActionType')}</th>
                    <th scope="col">{t(lang, 'trafficBasis')}</th>
                    <th scope="col">{t(lang, 'members')}</th>
                  </tr>
                </thead>
                <tbody>
                  {groups.data.groups.map((group) => (
                    <tr key={group.id} onClick={() => setSelectedId(group.id)} className="table-row-clickable">
                      <td>{group.name}</td>
                      <td>{group.description}</td>
                      <td>{group.default_policy_name ?? t(lang, 'noPolicy')}</td>
                      <td>{actionLabel(group.action_type, lang)}</td>
                      <td data-testid={`group-basis-${group.id}`}>{basisLabel(group.traffic_basis ?? 'both', lang)}</td>
                      <td>{group.member_count}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        )}
        <div className="toolbar">
          <button data-testid="group-create" type="button" onClick={() => setCreateOpen(true)}
            className="btn-primary">{t(lang, 'createGroup')}</button>
        </div>
        {created && <p data-testid="group-created" className="success-message">{t(lang, 'groupCreated')}</p>}
        {updated && <p data-testid="group-updated" className="success-message">{t(lang, 'groupUpdated')}</p>}
        {notice && <p data-testid="group-error" role="alert" className="error-message">{t(lang, 'loadError')}: {notice}</p>}
      </div>
      {/* Popups round (user, 2026-11-30): a group's members +
          effective action open as a portaled modal (row detail),
          not as an inline panel under the table. */}
      {selectedId !== null && detail.data.group && (
        <Modal title={detail.data.group.name} onClose={() => setSelectedId(null)} testId="group-detail-modal">
          <LoadState loading={detail.loading} error={detail.error} onRetry={detail.retry} />
          {!detail.loading && !detail.error && (
            <>
              <p data-testid="effective-action" className="settings-meta">
                {t(lang, 'effectiveAction')}: {t(lang, levelKey[effective.data.level] ?? 'levelNone')}
                {effective.data.policy ? ` — ${effective.data.policy.name}` : ''}
                {effective.data.steps.length > 0 ? ` (${effective.data.steps.map((s) => actionLabel(s.kind, lang)).join(' → ')})` : ''}
              </p>
              {detail.data.group.members.length === 0 ? (
                <EmptyState testId="group-members-empty" />
              ) : (
              <div className="table-wrap">
                <table data-testid="group-members-table">
                  <thead>
                    <tr>
                      <th scope="col">{t(lang, 'service')}</th>
                      <th scope="col">{t(lang, 'package')}</th>
                      <th scope="col">{t(lang, 'status')}</th>
                      <th scope="col"><span className="sr-only">{t(lang, 'details')}</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {detail.data.group.members.map((member) => (
                      <tr key={member.id}>
                        <td className="key-cell">{member.public_id}</td>
                        <td>{member.package}</td>
                        <td>{statusLabel(member.status, lang)}</td>
                        <td>
                          <button type="button" data-testid={`member-remove-${member.id}`}
                            onClick={() => run(async () => {
                              await apiDelete(`/service-groups/${selectedId}/members/${member.id}`)
                              detail.retry()
                              groups.retry()
                            })}
                            className="btn-ghost btn-compact">{t(lang, 'removeMember')}</button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              )}
              <div className="toolbar">
                <input data-testid="member-service-id" value={memberServiceId}
                  onChange={(event) => setMemberServiceId(event.target.value)}
                  inputMode="numeric" placeholder={t(lang, 'service')} />
                <button data-testid="member-add" type="button"
                  onClick={() => run(async () => {
                    await apiPost(`/service-groups/${selectedId}/members`, { service_id: Number(memberServiceId) })
                    detail.retry()
                    groups.retry()
                  })}
                  className="btn-primary"><Plus size={16} aria-hidden="true" />{t(lang, 'addMember')}</button>
                <button data-testid="group-edit" type="button"
                  onClick={() => { if (detail.data.group) openEdit(detail.data.group) }}
                  className="btn-ghost"><Pencil size={16} aria-hidden="true" />{t(lang, 'edit')}</button>
                <button data-testid="group-delete" type="button"
                  onClick={() => run(async () => {
                    await apiDelete(`/service-groups/${selectedId}`)
                    setSelectedId(null)
                    groups.retry()
                  })}
                  className="btn-ghost"><Trash2 size={16} aria-hidden="true" />{t(lang, 'delete')}</button>
              </div>
            </>
          )}
        </Modal>
      )}
      {editOpen && selectedId !== null && (
        <Modal title={t(lang, 'editServiceGroup')} onClose={() => setEditOpen(false)} testId="group-edit-modal">
          <form
            data-testid="group-edit-form"
            onSubmit={(event) => {
              event.preventDefault()
              run(async () => {
                await apiPut(`/service-groups/${selectedId}`, {
                  name: editName, description: editDesc,
                  default_policy_id: editPolicy ? Number(editPolicy) : null,
                  action_type: editActionType,
                  traffic_basis: editBasis,
                })
                // An edit is NOT a creation: it used to show the
                // "group created" text inside the red error element.
                setUpdated(true)
                setCreated(false)
                setEditOpen(false)
                groups.retry()
                detail.retry()
              })
            }}
          >
            <div className="form-group">
              <label htmlFor="group-edit-name">{t(lang, 'groupName')}</label>
              <input id="group-edit-name" data-testid="group-edit-name" value={editName}
                onChange={(event) => setEditName(event.target.value)} required />
            </div>
            <div className="form-group">
              <label htmlFor="group-edit-desc">{t(lang, 'description')}</label>
              <input id="group-edit-desc" data-testid="group-edit-desc" value={editDesc}
                onChange={(event) => setEditDesc(event.target.value)} />
            </div>
            <div className="form-group">
              <label htmlFor="group-edit-policy">{t(lang, 'defaultPolicy')}</label>
              <input id="group-edit-policy" data-testid="group-edit-policy" value={editPolicy}
                onChange={(event) => setEditPolicy(event.target.value)}
                inputMode="numeric" placeholder={t(lang, 'policyIdPlaceholder')} />
            </div>
            <div className="form-group">
              <label htmlFor="group-edit-action">{t(lang, 'serviceGroupActionType')}</label>
              <select id="group-edit-action" data-testid="group-edit-action" value={editActionType}
                onChange={(event) => setEditActionType(event.target.value)}>
                {(['notify', 'throttle', 'suspend', 'resume'] as const).map((a) => (
                  <option key={a} value={a}>{actionLabel(a, lang)}</option>
                ))}
              </select>
            </div>
            <div className="form-group">
              <label htmlFor="group-edit-basis">{t(lang, 'trafficBasis')}</label>
              <select id="group-edit-basis" data-testid="group-edit-basis" value={editBasis}
                onChange={(event) => setEditBasis(event.target.value as 'download' | 'upload' | 'both')}>
                <option value="both">{t(lang, 'basisBoth')}</option>
                <option value="download">{t(lang, 'basisDownload')}</option>
                <option value="upload">{t(lang, 'basisUpload')}</option>
              </select>
            </div>
            <div className="modal-actions">
              <button type="button" className="btn-ghost" onClick={() => setEditOpen(false)}>
                {t(lang, 'cancel')}
              </button>
              <button data-testid="group-edit-submit" type="submit" className="btn-primary">
                {t(lang, 'save')}
              </button>
            </div>
          </form>
        </Modal>
      )}
      {createOpen && (
        <Modal title={t(lang, 'createGroup')} onClose={() => setCreateOpen(false)} testId="group-create-modal">
          <form
            data-testid="group-create-form"
            onSubmit={(event) => {
              event.preventDefault()
              setCreated(false)
              run(async () => {
                await apiPost('/service-groups/create', {
                  name: groupName, description: groupDesc,
                  default_policy_id: groupPolicy ? Number(groupPolicy) : null,
                  action_type: groupActionType,
                  traffic_basis: groupBasis,
                })
                setCreated(true)
                setUpdated(false)
                groups.retry()
              })
              setCreateOpen(false)
            }}
          >
            <div className="form-group">
              <label htmlFor="group-create-name">{t(lang, 'groupName')}</label>
              <input id="group-create-name" data-testid="group-create-name" value={groupName}
                onChange={(event) => setGroupName(event.target.value)} required />
            </div>
            <div className="form-group">
              <label htmlFor="group-create-desc">{t(lang, 'description')}</label>
              <input id="group-create-desc" data-testid="group-create-desc" value={groupDesc}
                onChange={(event) => setGroupDesc(event.target.value)} />
            </div>
            <div className="form-group">
              <label htmlFor="group-create-policy">{t(lang, 'defaultPolicy')}</label>
              <input id="group-create-policy" data-testid="group-create-policy" value={groupPolicy}
                onChange={(event) => setGroupPolicy(event.target.value)}
                inputMode="numeric" placeholder={t(lang, 'policyIdPlaceholder')} />
            </div>
            <div className="form-group">
              <label htmlFor="group-create-action">{t(lang, 'serviceGroupActionType')}</label>
              <select id="group-create-action" data-testid="group-create-action" value={groupActionType}
                onChange={(event) => setGroupActionType(event.target.value)}>
                {(['notify', 'throttle', 'suspend', 'resume'] as const).map((a) => (
                  <option key={a} value={a}>{actionLabel(a, lang)}</option>
                ))}
              </select>
            </div>
            <div className="form-group">
              <label htmlFor="group-create-basis">{t(lang, 'trafficBasis')}</label>
              <select id="group-create-basis" data-testid="group-create-basis" value={groupBasis}
                onChange={(event) => setGroupBasis(event.target.value as 'download' | 'upload' | 'both')}>
                <option value="both">{t(lang, 'basisBoth')}</option>
                <option value="download">{t(lang, 'basisDownload')}</option>
                <option value="upload">{t(lang, 'basisUpload')}</option>
              </select>
            </div>
            <div className="modal-actions">
              <button type="button" className="btn-ghost" onClick={() => setCreateOpen(false)}>
                {t(lang, 'cancel')}
              </button>
              <button data-testid="group-create-submit" type="submit" className="btn-primary">
                {t(lang, 'createGroup')}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </>
  )
}
