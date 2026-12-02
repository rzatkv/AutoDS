import { apiDelete, apiPost, apiPut } from '../api'
import { ConfirmDialog, Modal } from '../components/Modal'
import { useLiveQuery } from '../components/widgets'
import { useApp } from '../context'
import { t, type Lang, type TranslationKey } from '../i18n'
import { EmptyState, LoadState, PageIntro } from './shared'
import { basisLabel } from './ServicesPage'
import { useState } from 'react'
import { Pencil, Plus, Trash2 } from 'lucide-react'

type GroupRow = {
  id: number; name: string; description: string; action_type: string; member_count: number
  /** Traffic basis (round 3, 2026-12-01): the group's explicit basis. */
  traffic_basis?: 'download' | 'upload' | 'both'
}

const ACTION_TYPES = ['notify', 'throttle', 'suspend', 'resume'] as const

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

type GroupForm = { name: string; description: string; action_type: string; traffic_basis: 'download' | 'upload' | 'both' }

/** Customer groups (widgets round): popup add/edit/delete + action
 * assignment per group. Source: CRUD /customer-groups. */
export function CustomerGroupsPage() {
  const { lang } = useApp()
  const groups = useLiveQuery<{ groups: GroupRow[] }>('/customer-groups', { groups: [] })
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<GroupRow | null>(null)
  const [form, setForm] = useState<GroupForm>({ name: '', description: '', action_type: 'notify', traffic_basis: 'both' })
  const [deleteTarget, setDeleteTarget] = useState<GroupRow | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  function openCreate() {
    setEditing(null)
    setForm({ name: '', description: '', action_type: 'notify', traffic_basis: 'both' })
    setFormOpen(true)
  }
  function openEdit(group: GroupRow) {
    setEditing(group)
    setForm({ name: group.name, description: group.description, action_type: group.action_type, traffic_basis: group.traffic_basis ?? 'both' })
    setFormOpen(true)
  }
  async function save() {
    setNotice(null)
    try {
      if (editing) {
        await apiPut(`/customer-groups/${editing.id}`, form)
        setNotice(t(lang, 'customerGroupUpdated'))
      } else {
        await apiPost('/customer-groups', form)
        setNotice(t(lang, 'customerGroupCreated'))
      }
      setFormOpen(false)
      groups.retry()
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err))
    }
  }
  async function remove(group: GroupRow) {
    setNotice(null)
    try {
      await apiDelete(`/customer-groups/${group.id}`)
      setNotice(t(lang, 'customerGroupDeleted'))
      setDeleteTarget(null)
      groups.retry()
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err))
    }
  }
  return (
    <>
      <PageIntro title={t(lang, 'customerGroups')} />
      <div className="col-span-full">
        <div className="toolbar">
          <button data-testid="customer-group-create" type="button" onClick={openCreate}
            className="btn-primary"><Plus size={16} aria-hidden="true" />{t(lang, 'addCustomerGroup')}</button>
        </div>
        {notice && <p data-testid="customer-group-notice" className="success-message">{notice}</p>}
        <LoadState loading={groups.loading} error={groups.error} onRetry={groups.retry} />
        {!groups.loading && !groups.error && (
          groups.data.groups.length === 0 ? (
            <EmptyState testId="customer-groups-empty" label={t(lang, 'noCustomerGroups')} />
          ) : (
            <div className="table-wrap">
              <table data-testid="customer-groups-table">
                <thead>
                  <tr>
                    <th scope="col">{t(lang, 'groupName')}</th>
                    <th scope="col">{t(lang, 'description')}</th>
                    <th scope="col">{t(lang, 'serviceGroupActionType')}</th>
                    <th scope="col">{t(lang, 'trafficBasis')}</th>
                    <th scope="col">{t(lang, 'members')}</th>
                    <th scope="col"><span className="sr-only">{t(lang, 'details')}</span></th>
                  </tr>
                </thead>
                <tbody>
                  {groups.data.groups.map((group) => (
                    <tr key={group.id}>
                      <td>{group.name}</td>
                      <td>{group.description}</td>
                      <td>{actionLabel(group.action_type, lang)}</td>
                      <td data-testid={`customer-group-basis-${group.id}`}>{basisLabel(group.traffic_basis ?? 'both', lang)}</td>
                      <td>{group.member_count}</td>
                      <td className="actions-cell">
                        <button type="button" data-testid={`customer-group-edit-${group.id}`}
                          onClick={() => openEdit(group)} className="btn-ghost btn-compact"><Pencil size={16} aria-hidden="true" />{t(lang, 'edit')}</button>
                        <button type="button" data-testid={`customer-group-delete-${group.id}`}
                          onClick={() => setDeleteTarget(group)} className="btn-ghost btn-compact"><Trash2 size={16} aria-hidden="true" />{t(lang, 'delete')}</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        )}
      </div>
      {formOpen && (
        <Modal title={t(lang, editing ? 'editCustomerGroup' : 'addCustomerGroup')}
          onClose={() => setFormOpen(false)} testId="customer-group-modal">
          <form data-testid="customer-group-form"
            onSubmit={(event) => { event.preventDefault(); save() }}>
            <div className="form-group">
              <label htmlFor="customer-group-name">{t(lang, 'groupName')}</label>
              <input id="customer-group-name" data-testid="customer-group-name" value={form.name}
                onChange={(event) => setForm({ ...form, name: event.target.value })} required />
            </div>
            <div className="form-group">
              <label htmlFor="customer-group-desc">{t(lang, 'description')}</label>
              <input id="customer-group-desc" data-testid="customer-group-desc" value={form.description}
                onChange={(event) => setForm({ ...form, description: event.target.value })} />
            </div>
            <div className="form-group">
              <label htmlFor="customer-group-action">{t(lang, 'serviceGroupActionType')}</label>
              <select id="customer-group-action" data-testid="customer-group-action" value={form.action_type}
                onChange={(event) => setForm({ ...form, action_type: event.target.value })}>
                {ACTION_TYPES.map((action) => (
                  <option key={action} value={action}>{actionLabel(action, lang)}</option>
                ))}
              </select>
            </div>
            <div className="form-group">
              <label htmlFor="customer-group-basis">{t(lang, 'trafficBasis')}</label>
              <select id="customer-group-basis" data-testid="customer-group-basis" value={form.traffic_basis}
                onChange={(event) => setForm({ ...form, traffic_basis: event.target.value as GroupForm['traffic_basis'] })}>
                <option value="both">{t(lang, 'basisBoth')}</option>
                <option value="download">{t(lang, 'basisDownload')}</option>
                <option value="upload">{t(lang, 'basisUpload')}</option>
              </select>
            </div>
            <div className="modal-actions">
              <button type="button" className="btn-ghost" onClick={() => setFormOpen(false)}>{t(lang, 'cancel')}</button>
              <button data-testid="customer-group-submit" type="submit" className="btn-primary">{t(lang, 'save')}</button>
            </div>
          </form>
        </Modal>
      )}
      {deleteTarget && (
        <ConfirmDialog
          title={t(lang, 'delete')}
          message={t(lang, 'confirmDeleteCustomerGroup')}
          confirmLabel={t(lang, 'delete')}
          onCancel={() => setDeleteTarget(null)}
          onConfirm={() => remove(deleteTarget)}
        />
      )}
    </>
  )
}
