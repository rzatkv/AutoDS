import { RowDetailModal } from '../components/Modal'
import { useLiveQuery } from '../components/widgets'
import { useApp } from '../context'
import { t } from '../i18n'
import { type Row } from './shared'
import { DataTable, LoadState, PageIntro } from './shared'
import { useState } from 'react'

// Role management moved to its own page (GAP 4 fix): RolesPage.tsx
// owns the roles list + create/edit/delete. These re-exports keep
// existing imports working.
export { usePermissions } from './RolesPage'
export type { PermissionShape, RoleShape } from './RolesPage'

export function AdminsPage() {
  const { lang } = useApp()
  const { data, loading, error, retry } = useLiveQuery<{ admins: Row[] }>('/admins', { admins: [] })
  const [selected, setSelected] = useState<Row | null>(null)
  return (
    <>
      <PageIntro title={t(lang, 'admins')} />
      <div className="col-span-full">
        <LoadState loading={loading} error={error} onRetry={retry} />
        {!loading && !error && (
          <DataTable
            rows={data.admins}
            testId="admins-table"
            caption={t(lang, 'admins')}
            onRowClick={(row) => setSelected(row)}
          />
        )}
      </div>
      {selected && (
        <RowDetailModal title={t(lang, 'rowDetails')} row={selected} onClose={() => setSelected(null)} />
      )}
    </>
  )
}
