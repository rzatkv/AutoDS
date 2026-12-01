import { useLiveQuery } from '../components/widgets'
import { useApp } from '../context'
import { t } from '../i18n'
import { EmptyState, LoadState, PageIntro } from './shared'
import { useState } from 'react'

type PolicyRow = { id: number; name: string; action: string; quota_percent_trigger: number; is_active: boolean }
type TemplateRow = {
  id: number; name: string; model: string; action: string; enabled: boolean; content: string
}

type ActionListRow = {
  id: number; name: string; action: string; model: string; threshold: string; active: boolean
}

/** Actions list: one tab per list (policies / command templates),
 * each tab its own table, with a search box and action/status
 * filters above the tabs. Sources: GET /policies and
 * GET /command-templates. */
export function DeviceActionsPage() {
  const { lang, navigate } = useApp()
  const [search, setSearch] = useState('')
  const [action, setAction] = useState('')
  const [status, setStatus] = useState('')
  const [activeTab, setActiveTab] = useState<'policies' | 'templates'>('policies')
  const policiesQuery = useLiveQuery<{ policies: PolicyRow[] }>('/policies', { policies: [] })
  const templatesQuery = useLiveQuery<{ templates: TemplateRow[] }>('/command-templates', { templates: [] })
  const policyRows: ActionListRow[] = policiesQuery.data.policies.map((policy) => ({
    id: policy.id, name: policy.name, action: policy.action, model: '',
    threshold: `${policy.quota_percent_trigger}%`, active: policy.is_active,
  }))
  const templateRows: ActionListRow[] = templatesQuery.data.templates.map((template) => ({
    id: template.id, name: template.name, action: template.action, model: template.model,
    threshold: '', active: template.enabled,
  }))
  // Filter options come from the data itself: every action value present.
  const actions = [...new Set([...policyRows.map((row) => row.action), ...templateRows.map((row) => row.action)])].sort()
  const q = search.trim().toLowerCase()
  function visible(rows: ActionListRow[]): ActionListRow[] {
    return rows.filter((row) => {
      const haystack = [row.name, row.action, row.model, row.threshold, t(lang, row.active ? 'active' : 'inactive')].join(' ').toLowerCase()
      return (!q || haystack.includes(q))
        && (!action || row.action === action)
        && (!status || (status === 'active') === row.active)
    })
  }
  const rows = visible(activeTab === 'policies' ? policyRows : templateRows)
  const loading = policiesQuery.loading || templatesQuery.loading
  const error = policiesQuery.error ?? templatesQuery.error
  function retry() { policiesQuery.retry(); templatesQuery.retry() }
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
              <option key={value} value={value}>{value}</option>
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
        <LoadState loading={loading} error={error} onRetry={retry} />
        {!loading && !error && (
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
                          <td>{row.action}</td>
                          <td>{row.threshold}</td>
                          <td>{t(lang, row.active ? 'active' : 'inactive')}</td>
                          <td>
                            <button type="button" data-testid={`device-actions-policy-manage-${row.id}`}
                              onClick={() => navigate('policies')}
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
                          <td>{row.action}</td>
                          <td>{t(lang, row.active ? 'active' : 'inactive')}</td>
                          <td>
                            <button type="button" data-testid={`device-actions-template-manage-${row.id}`}
                              onClick={() => navigate('templates')}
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
    </>
  )
}
