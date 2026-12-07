import { apiDelete, apiPost, apiPut } from '../api'
import { ConfirmDialog, Modal } from '../components/Modal'
import { useLiveQuery } from '../components/widgets'
import { useApp } from '../context'
import { t, type Lang } from '../i18n'
import { LoadState, PageIntro } from './shared'
import { useState } from 'react'
import { Check } from 'lucide-react'

export type RoleShape = {
  id: number
  code: string
  name_en: string
  name_fa: string
  permissions: string[]
}

export type PermissionShape = { id: number; code: string; description: string }

/**
 * Permission gating: the current admin's
 * permissions come from GET /auth/me (roles + permissions). The
 * super_admin role implies every permission, so the canned login
 * (super_admin) keeps full access even though the canned /auth/me
 * returns an empty permissions list.
 */
export function usePermissions() {
  const { data } = useLiveQuery<{ roles?: string[]; permissions?: string[] }>(
    '/auth/me', { roles: [], permissions: [] },
  )
  const roles = data.roles ?? []
  const permissions = data.permissions ?? []
  const all = roles.includes('super_admin')
  // Admin gate (round 18, admin sessions page + nav): the admin and
  // super_admin roles, or the sessions.manage permission — the same
  // rule the canned layer enforces server-side-style on the admin sessions
  // endpoints and SecuritySection uses for its admin-only section.
  const isAdmin = all || roles.includes('admin') || permissions.includes('sessions.manage')
  return {
    can: (code: string) => all || permissions.includes(code),
    isSuperAdmin: all,
    isAdmin,
  }
}

function RoleFormModal({ lang, role, permissions, onClose, onSaved }: {
  lang: Lang
  role: RoleShape | null
  permissions: PermissionShape[]
  onClose: () => void
  onSaved: (role: RoleShape) => void
}) {
  const [code, setCode] = useState(role?.code ?? '')
  const [nameEn, setNameEn] = useState(role?.name_en ?? '')
  const [nameFa, setNameFa] = useState(role?.name_fa ?? '')
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set(role?.permissions ?? []))
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  function toggle(codeValue: string) {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(codeValue)) next.delete(codeValue)
      else next.add(codeValue)
      return next
    })
  }

  async function save() {
    setError(null)
    setBusy(true)
    try {
      const perms = [...selected]
      if (role) {
        await apiPut(`/roles/${role.id}`, { name_en: nameEn, name_fa: nameFa, permissions: perms })
        onSaved({ ...role, name_en: nameEn, name_fa: nameFa, permissions: perms })
      } else {
        // Use the id the server returns (canned layer and real backend both
        // return the created role flat): a synthetic Date.now() id
        // breaks the very next edit — PUT /roles/<fake-id> 404s
        // ("role not found") and the modal stays open on the error.
        const created = await apiPost<RoleShape>('/roles/create', { code, name_en: nameEn, name_fa: nameFa, permissions: perms })
        onSaved({ id: created.data?.id ?? Date.now(), code, name_en: nameEn, name_fa: nameFa, permissions: perms })
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      title={role ? t(lang, 'editRole') : t(lang, 'createRole')}
      onClose={onClose}
      testId="role-form-modal"
      footer={(
        <>
          <button type="button" className="btn-ghost" onClick={onClose}>{t(lang, 'cancel')}</button>
          <button type="button" data-testid="role-form-submit" className="btn-primary" disabled={busy || (!role && !code.trim())} onClick={save}>
            {t(lang, 'save')}
          </button>
        </>
      )}
    >
      <form className="settings-form" onSubmit={(event) => { event.preventDefault(); save() }}>
        {!role && (
          <div className="form-group">
            <label htmlFor="role-code">{t(lang, 'roleCode')}</label>
            {/* Placeholder stays a Latin snake_case code example on
                purpose: the role code is a machine identifier, and a
                translated example would invite typing Persian here. */}
            <input id="role-code" data-testid="role-code" value={code}
              onChange={(event) => setCode(event.target.value)} placeholder="support_agent" />
          </div>
        )}
        <div className="form-group">
          <label htmlFor="role-name-en">{t(lang, 'roleNameEn')}</label>
          <input id="role-name-en" data-testid="role-name-en" value={nameEn}
            onChange={(event) => setNameEn(event.target.value)} />
        </div>
        <div className="form-group">
          <label htmlFor="role-name-fa">{t(lang, 'roleNameFa')}</label>
          <input id="role-name-fa" data-testid="role-name-fa" value={nameFa}
            onChange={(event) => setNameFa(event.target.value)} />
        </div>
        <div className="form-group">
          <span className="form-label">{t(lang, 'permissions')}</span>
          <div className="chip-list" data-testid="role-permissions">
            {permissions.map((perm) => (
              <button
                key={perm.code}
                type="button"
                data-testid={`role-perm-${perm.code}`}
                className="perm-chip"
                aria-pressed={selected.has(perm.code)}
                title={perm.description || perm.code}
                onClick={() => toggle(perm.code)}
              >
                {selected.has(perm.code) && <Check size={14} aria-hidden="true" />}{perm.code}
              </button>
            ))}
          </div>
          {permissions.length === 0 && <p className="settings-meta">{t(lang, 'noResults')}</p>}
        </div>
        {error && <p data-testid="role-form-error" role="alert" className="error-message">{t(lang, 'saveFailed')}: {error}</p>}
      </form>
    </Modal>
  )
}

/** Roles management: separate roles list with
 * create / edit / delete + permission assignment from the permissions
 * list, with permission gating (actions the current role lacks are
 * hidden). Moved out of AdminsPage (GAP 4 fix): roles now have their
 * own page, route ('roles') and sidebar entry. */
export function RolesPage() {
  const { lang } = useApp()
  const { can } = usePermissions()
  const { data, loading, error, retry } = useLiveQuery<{ roles: RoleShape[] }>('/roles', { roles: [] })
  const permsQuery = useLiveQuery<{ permissions: PermissionShape[] }>('/permissions', { permissions: [] })
  const [localRoles, setLocalRoles] = useState<RoleShape[] | null>(null)
  const [editing, setEditing] = useState<RoleShape | null>(null)
  const [creating, setCreating] = useState(false)
  const [pendingDelete, setPendingDelete] = useState<RoleShape | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [failed, setFailed] = useState<string | null>(null)

  // The canned fallback returns the empty shape for /roles until canned
  // data is wired; server rows win whenever the API returns them.
  const roles = localRoles ?? (data.roles ?? [])
  const permissions = permsQuery.data.permissions ?? []
  const canWrite = can('roles.write')
  const canRead = can('roles.read')

  async function remove(role: RoleShape) {
    setFailed(null)
    try {
      await apiDelete(`/roles/${role.id}/delete`)
      setLocalRoles(roles.filter((r) => r.id !== role.id))
      setNotice(t(lang, 'roleDeleted'))
      retry()
    } catch (err) {
      setFailed(err instanceof Error ? err.message : String(err))
    } finally {
      setPendingDelete(null)
    }
  }

  return (
    <>
      <PageIntro title={t(lang, 'roles')} />
      <div className="col-span-full">
        <section data-testid="roles-section" className="glass-card chart-card" aria-label={t(lang, 'roles')}>
          <h3 className="chart-title">{t(lang, 'roles')}</h3>
          <LoadState loading={loading} error={error} onRetry={retry} />
          {!loading && !error && !canRead && (
            <p className="settings-meta">{t(lang, 'noResults')}</p>
          )}
          {!loading && !error && canRead && (
            <>
              {canWrite && (
                <div className="toolbar">
                  <button type="button" data-testid="role-add" className="btn-primary" onClick={() => setCreating(true)}>
                    {t(lang, 'createRole')}
                  </button>
                </div>
              )}
              {roles.length === 0 ? (
                <p data-testid="roles-empty" className="dashboard-empty">{t(lang, 'noRoles')}</p>
              ) : (
                <ul className="settings-row-list" data-testid="roles-list">
                  {roles.map((role) => (
                    <li key={role.id} className="settings-row" data-testid={`role-${role.code}`}>
                      <div className="row-main">
                        <div className="row-title">{lang === 'fa' ? (role.name_fa || role.name_en) : (role.name_en || role.name_fa)}</div>
                        <div className="row-sub">{role.code} · {role.permissions.length} {t(lang, 'permissions')}</div>
                      </div>
                      {canWrite && (
                        <div className="row-actions">
                          <button type="button" data-testid={`role-edit-${role.code}`} className="btn-ghost" onClick={() => setEditing(role)}>
                            {t(lang, 'edit')}
                          </button>
                          {role.code !== 'super_admin' && (
                            <button type="button" data-testid={`role-delete-${role.code}`} className="btn-ghost" onClick={() => setPendingDelete(role)}>
                              {t(lang, 'delete')}
                            </button>
                          )}
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
          {notice && <p data-testid="roles-notice" className="success-message">{notice}</p>}
          {failed && <p data-testid="roles-error" role="alert" className="error-message">{t(lang, 'saveFailed')}: {failed}</p>}
          {(creating || editing) && (
            <RoleFormModal
              lang={lang}
              role={editing}
              permissions={permissions}
              onClose={() => { setCreating(false); setEditing(null) }}
              onSaved={(saved) => {
                setLocalRoles((prev) => {
                  const base = prev ?? (data.roles ?? [])
                  if (editing) return base.map((r) => (r.id === saved.id ? saved : r))
                  return [...base, saved]
                })
                setNotice(t(lang, editing ? 'roleUpdated' : 'roleCreated'))
                setCreating(false)
                setEditing(null)
                retry()
              }}
            />
          )}
          {pendingDelete && (
            <ConfirmDialog
              title={t(lang, 'delete')}
              message={t(lang, 'confirmDeleteRole')}
              confirmLabel={t(lang, 'delete')}
              onCancel={() => setPendingDelete(null)}
              onConfirm={() => remove(pendingDelete)}
            />
          )}
        </section>
      </div>
    </>
  )
}
