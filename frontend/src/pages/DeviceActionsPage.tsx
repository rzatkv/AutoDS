import { useLiveQuery } from '../components/widgets'
import { useApp } from '../context'
import { t } from '../i18n'
import { EmptyState, LoadState, PageIntro } from './shared'

type PolicyRow = { id: number; name: string; action: string; quota_percent_trigger: number; is_active: boolean }
type TemplateRow = {
  id: number; name: string; model: string; action: string; enabled: boolean; content: string
}

/** Actions list (widgets round): the exhaustion actions that run when
 * traffic runs out — policies (trigger + action) and command templates
 * (one shell per model + action). Sources: GET /policies and
 * GET /command-templates. */
export function DeviceActionsPage() {
  const { lang, navigate } = useApp()
  const policies = useLiveQuery<{ policies: PolicyRow[] }>('/policies', { policies: [] })
  const templates = useLiveQuery<{ templates: TemplateRow[] }>('/command-templates', { templates: [] })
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
      </div>
      <div className="col-span-full">
        <LoadState loading={policies.loading} error={policies.error} onRetry={policies.retry} />
        {!policies.loading && !policies.error && (
          policies.data.policies.length === 0 ? (
            <EmptyState testId="device-actions-empty" />
          ) : (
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
                  {policies.data.policies.map((policy) => (
                    <tr key={policy.id}>
                      <td>{policy.name}</td>
                      <td>{policy.action}</td>
                      <td>{policy.quota_percent_trigger}%</td>
                      <td>{t(lang, policy.is_active ? 'active' : 'suspended')}</td>
                      <td>
                        <button type="button" data-testid={`device-actions-policy-manage-${policy.id}`}
                          onClick={() => navigate('policies')}
                          className="btn-ghost btn-compact">{t(lang, 'manage')}</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        )}
      </div>
      <div className="col-span-full">
        <LoadState loading={templates.loading} error={templates.error} onRetry={templates.retry} />
        {!templates.loading && !templates.error && templates.data.templates.length > 0 && (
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
                {templates.data.templates.map((template) => (
                  <tr key={template.id}>
                    <td>{template.name}</td>
                    <td>{template.model}</td>
                    <td>{template.action}</td>
                    <td>{t(lang, template.enabled ? 'active' : 'suspended')}</td>
                    <td>
                      <button type="button" data-testid={`device-actions-template-manage-${template.id}`}
                        onClick={() => navigate('templates')}
                        className="btn-ghost btn-compact">{t(lang, 'manage')}</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  )
}
