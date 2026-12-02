import { apiDelete, apiPost, apiPut } from '../api'
import { ConfirmDialog, Modal, RowDetailModal } from '../components/Modal'
import { useLiveQuery } from '../components/widgets'
import { useApp } from '../context'
import { t, type Lang } from '../i18n'
import { type Row } from './shared'
import { EmptyState, LoadState, PageIntro } from './shared'
import { usePermissions, type RoleShape } from './RolesPage'
import { useState, type FormEvent } from 'react'

// Role management moved to its own page (GAP 4 fix): RolesPage.tsx
// owns the roles list + create/edit/delete. These re-exports keep
// existing imports working.
export { usePermissions } from './RolesPage'
export type { PermissionShape, RoleShape } from './RolesPage'

type AdminRow = {
  id: number
  username: string
  email?: string
  full_name?: string
  role?: string
  roles?: string[]
  is_active?: boolean
}

function roleOf(row: AdminRow): string {
  return row.role ?? row.roles?.join(', ') ?? '—'
}

function AdminFormModal({ lang, admin, roles, onClose, onSaved }: {
  lang: Lang
  admin: AdminRow | null
  roles: RoleShape[]
  onClose: () => void
  onSaved: (message: string) => void
}) {
  const [username, setUsername] = useState('')
  const [email, setEmail] = useState(admin?.email ?? '')
  const [fullName, setFullName] = useState(admin?.full_name ?? '')
  const [password, setPassword] = useState('')
  const [selected, setSelected] = useState<ReadonlySet<string>>(
    new Set(admin ? [roleOf(admin)] : []),
  )
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  function toggleRole(code: string) {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(code)) next.delete(code)
      else next.add(code)
      return next
    })
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    setError(null)
    setBusy(true)
    try {
      const roleCodes = [...selected]
      if (admin) {
        await apiPut(`/admins/${admin.id}/update`, { email, full_name: fullName, role_codes: roleCodes })
        onSaved(t(lang, 'adminUpdated'))
      } else {
        await apiPost('/admins/create', { username, email, full_name: fullName, password, role_codes: roleCodes })
        onSaved(t(lang, 'adminCreated'))
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      title={t(lang, admin ? 'editAdmin' : 'createAdmin')}
      onClose={onClose}
      testId="admin-form-modal"
    >
      <form
        className="settings-form"
        data-testid="admin-form"
        onSubmit={submit}
      >
        {!admin && (
          <div className="form-group">
            <label htmlFor="admin-username">{t(lang, 'username')}</label>
            <input
              id="admin-username" data-testid="admin-username" value={username}
              onChange={(event) => setUsername(event.target.value)} required autoComplete="off"
            />
          </div>
        )}
        <div className="form-group">
          <label htmlFor="admin-email">{t(lang, 'email')}</label>
          <input
            id="admin-email" data-testid="admin-email" type="email" value={email}
            onChange={(event) => setEmail(event.target.value)} required autoComplete="off"
          />
        </div>
        <div className="form-group">
          <label htmlFor="admin-full-name">{t(lang, 'adminFullName')}</label>
          <input
            id="admin-full-name" data-testid="admin-full-name" value={fullName}
            onChange={(event) => setFullName(event.target.value)} required autoComplete="off"
          />
        </div>
        {!admin && (
          <div className="form-group">
            <label htmlFor="admin-password">{t(lang, 'adminPassword')}</label>
            <input
              id="admin-password" data-testid="admin-password" type="password" value={password}
              onChange={(event) => setPassword(event.target.value)} required minLength={12} autoComplete="new-password"
            />
          </div>
        )}
        <div className="form-group">
          <span className="form-label">{t(lang, 'adminRoles')}</span>
          <div className="chip-list" data-testid="admin-roles">
            {roles.map((role) => {
              const active = selected.has(role.code)
              return (
                <button
                  key={role.code}
                  type="button"
                  data-testid={`admin-role-${role.code}`}
                  aria-pressed={active}
                  className={`chip${active ? ' active' : ''}`}
                  onClick={() => toggleRole(role.code)}
                >
                  {lang === 'fa' ? (role.name_fa || role.name_en) : (role.name_en || role.name_fa)}
                </button>
              )
            })}
          </div>
        </div>
        {error && <p data-testid="admin-form-error" className="error-state" role="alert">{error}</p>}
        <button data-testid="admin-form-submit" type="submit" className="btn-primary" disabled={busy}>
          {t(lang, 'save')}
        </button>
      </form>
    </Modal>
  )
}

export function AdminsPage() {
  const { lang } = useApp()
  const { data, loading, error, retry } = useLiveQuery<{ admins: AdminRow[] }>('/admins', { admins: [] })
  const rolesQuery = useLiveQuery<{ roles: RoleShape[] }>('/roles', { roles: [] })
  const { can } = usePermissions()
  const canCreate = can('admins.create')
  const canUpdate = can('admins.update')
  const canDelete = can('admins.delete')
  const [selected, setSelected] = useState<Row | null>(null)
  const [formAdmin, setFormAdmin] = useState<AdminRow | null | undefined>(undefined)
  const [deleteTarget, setDeleteTarget] = useState<AdminRow | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  // Role codes (e.g. 'super_admin') shown as the role's localized
  // name from /roles; unknown codes fall back to the raw code.
  function roleLabel(value: string): string {
    const roles = rolesQuery.data.roles ?? []
    return value.split(',').map((part) => {
      const code = part.trim()
      const found = roles.find((role) => role.code === code)
      if (!found) return code
      return lang === 'fa' ? (found.name_fa || found.name_en) : (found.name_en || found.name_fa)
    }).join(', ')
  }

  async function remove(admin: AdminRow) {
    try {
      await apiDelete(`/admins/${admin.id}`)
      setNotice(t(lang, 'adminDeleted'))
      setDeleteTarget(null)
      retry()
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err))
      setDeleteTarget(null)
    }
  }

  return (
    <>
      <PageIntro title={t(lang, 'admins')} />
      <div className="col-span-full">
        <LoadState loading={loading} error={error} onRetry={retry} />
        {!loading && !error && (
          <>
            {canCreate && (
              <div className="modal-actions">
                <button
                  type="button"
                  data-testid="admin-add"
                  className="btn-primary"
                  onClick={() => setFormAdmin(null)}
                >
                  {t(lang, 'createAdmin')}
                </button>
              </div>
            )}
            {data.admins.length === 0 ? (
              <EmptyState testId="admins-table-empty" />
            ) : (
            <div className="table-wrap">
              <table data-testid="admins-table">
                <caption className="table-caption">{t(lang, 'admins')}</caption>
                <thead>
                  <tr>
                    <th scope="col">{t(lang, 'username')}</th>
                    <th scope="col">{t(lang, 'role')}</th>
                    <th scope="col">{t(lang, 'status')}</th>
                    <th scope="col"><span className="sr-only">{t(lang, 'details')}</span></th>
                  </tr>
                </thead>
                <tbody>
                  {data.admins.map((row) => (
                    <tr
                      key={row.id}
                      onClick={() => setSelected({
                        id: row.id, username: row.username,
                        email: row.email ?? '', full_name: row.full_name ?? '',
                        role: roleLabel(roleOf(row)), is_active: row.is_active ?? true,
                      })}
                      className="table-row-clickable"
                    >
                      <td>{row.username}</td>
                      <td>{roleLabel(roleOf(row))}</td>
                      <td>{row.is_active === false ? t(lang, 'inactive') : t(lang, 'active')}</td>
                      <td>
                        <button
                          type="button"
                          data-testid={`admin-edit-${row.id}`}
                          className="btn-ghost btn-compact"
                          disabled={!canUpdate}
                          title={!canUpdate ? t(lang, 'adminNoPermission') : undefined}
                          onClick={(event) => { event.stopPropagation(); setFormAdmin(row) }}
                        >
                          {t(lang, 'editAdmin')}
                        </button>
                        <button
                          type="button"
                          data-testid={`admin-delete-${row.id}`}
                          className="btn-ghost btn-compact"
                          disabled={!canDelete}
                          title={!canDelete ? t(lang, 'adminNoPermission') : undefined}
                          onClick={(event) => { event.stopPropagation(); setDeleteTarget(row) }}
                        >
                          {t(lang, 'deleteAdmin')}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            )}
            {notice && <p data-testid="admins-notice" className="success-message">{notice}</p>}
          </>
        )}
      </div>
      {selected && (
        <RowDetailModal title={t(lang, 'rowDetails')} row={selected} onClose={() => setSelected(null)} />
      )}
      {formAdmin !== undefined && (
        <AdminFormModal
          lang={lang}
          admin={formAdmin}
          roles={rolesQuery.data.roles ?? []}
          onClose={() => setFormAdmin(undefined)}
          onSaved={(message) => { setNotice(message); setFormAdmin(undefined); retry() }}
        />
      )}
      {deleteTarget && (
        <ConfirmDialog
          title={t(lang, 'deleteAdmin')}
          message={t(lang, 'confirmDeleteAdmin')}
          confirmLabel={t(lang, 'deleteAdmin')}
          onCancel={() => setDeleteTarget(null)}
          onConfirm={() => remove(deleteTarget)}
        />
      )}
    </>
  )
}
