import { apiDelete, apiPost, apiPut } from '../api'
import { ConfirmDialog, Modal, RowDetailModal } from '../components/Modal'
import { useLiveQuery } from '../components/widgets'
import { useApp } from '../context'
import { t, type Lang } from '../i18n'
import { type Row } from './shared'
import { DataTable, LoadState, PageIntro } from './shared'
import { useState } from 'react'

export type RoleShape = {
  id: number
  code: string
  name_en: string
  name_fa: string
  permissions: string[]
}

export type PermissionShape = { id: number; code: string; description: string }

/**
 * Permission gating (LMP Roles.js pattern): the current admin's
 * permissions come from GET /auth/me (roles + permissions). The
 * super_admin role implies every permission, so the demo login
 * (super_admin) keeps full access even though the mock /auth/me
 * returns an empty permissions list.
 */
export function usePermissions() {
  const { data } = useLiveQuery<{ roles?: string[]; permissions?: string[] }>(
    '/auth/me', { roles: [], permissions: [] },
  )
  const roles = data.roles ?? []
  const permissions = data.permissions ?? []
  const all = roles.includes('super_admin')
  return {
    can: (code: string) => all || permissions.includes(code),
    isSuperAdmin: all,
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
        await apiPost('/roles/create', { code, name_en: nameEn, name_fa: nameFa, permissions: perms })
        onSaved({ id: Date.now(), code, name_en: nameEn, name_fa: nameFa, permissions: perms })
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
                {selected.has(perm.code) ? '✓ ' : ''}{perm.code}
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

/** Roles management, like LMP's Roles page: separate roles list with
 * create / edit / delete + permission assignment from the permissions
 * list, with permission gating (actions the current role lacks are
 * hidden). */
function RolesSection({ lang }: { lang: Lang }) {
  const { can } = usePermissions()
  const { data, loading, error, retry } = useLiveQuery<{ roles: RoleShape[] }>('/roles', { roles: [] })
  const permsQuery = useLiveQuery<{ permissions: PermissionShape[] }>('/permissions', { permissions: [] })
  const [localRoles, setLocalRoles] = useState<RoleShape[] | null>(null)
  const [editing, setEditing] = useState<RoleShape | null>(null)
  const [creating, setCreating] = useState(false)
  const [pendingDelete, setPendingDelete] = useState<RoleShape | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [failed, setFailed] = useState<string | null>(null)

  // The mock fallback returns the empty shape for /roles until mock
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
                      <button type="button" data-testid={`role-delete-${role.code}`} className="btn-ghost" onClick={() => setPendingDelete(role)}>
                        {t(lang, 'delete')}
                      </button>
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
  )
}

export function AdminsPage() {
  const { lang } = useApp()
  const { data, loading, error, retry } = useLiveQuery<{ admins: Row[] }>('/admins', { admins: [] })
  const [selected, setSelected] = useState<Row | null>(null)
  return (
    <>
      <PageIntro title={t(lang, 'adminsRoles')} />
      <div className="col-span-full">
        <LoadState loading={loading} error={error} onRetry={retry} />
        {!loading && !error && (
          <DataTable
            rows={data.admins}
            testId="admins-table"
            caption={t(lang, 'adminsRoles')}
            onRowClick={(row) => setSelected(row)}
          />
        )}
      </div>
      <div className="col-span-full">
        <RolesSection lang={lang} />
      </div>
      {selected && (
        <RowDetailModal title={t(lang, 'rowDetails')} row={selected} onClose={() => setSelected(null)} />
      )}
    </>
  )
}
