import { useLiveQuery } from '../components/widgets'
import { useApp } from '../context'
import { t } from '../i18n'
import { EmptyState, LoadState, PageIntro } from './shared'

type ActionLogRow = {
  id: number; action: string; device: string; service: string; status: string; created_at: string
}

/** Log of executed actions (widgets round). Source: GET /actions/log. */
export function ActionLogsPage() {
  const { lang } = useApp()
  const { data, loading, error, retry } = useLiveQuery<{ logs: ActionLogRow[] }>(
    '/actions/log', { logs: [] },
  )
  const rows = data.logs ?? []
  return (
    <>
      <PageIntro title={t(lang, 'actionLogs')} />
      <div className="col-span-full">
        <LoadState loading={loading} error={error} onRetry={retry} />
        {!loading && !error && (
          rows.length === 0 ? (
            <EmptyState testId="action-logs-empty" />
          ) : (
            <div className="table-wrap">
              <table data-testid="action-logs-table">
                <thead>
                  <tr>
                    <th scope="col">{t(lang, 'shellAction')}</th>
                    <th scope="col">{t(lang, 'actionDevice')}</th>
                    <th scope="col">{t(lang, 'actionService')}</th>
                    <th scope="col">{t(lang, 'status')}</th>
                    <th scope="col">{t(lang, 'executedAt')}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.id}>
                      <td>{row.action}</td>
                      <td>{row.device}</td>
                      <td className="key-cell">{row.service}</td>
                      <td>{row.status}</td>
                      <td>{new Date(row.created_at).toLocaleString(lang === 'fa' ? 'fa-IR' : 'en-US')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        )}
      </div>
    </>
  )
}
