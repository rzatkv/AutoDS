import { StatusPill, useLiveQuery } from '../components/widgets'
import { useApp } from '../context'
import { formatDateTimeInSystem, t } from '../i18n'
import { EmptyState, LoadState, PageIntro, type Row } from './shared'

type ActionLogRow = {
  id: number; action: string; device: string; service: string; status: string; created_at: string
}

/** Log of executed actions (widgets round). Source: GET /actions/log. */
export function ActionLogsPage() {
  const { lang, calendarSystem } = useApp()
  const { data, loading, error, retry } = useLiveQuery<{ logs: ActionLogRow[] }>(
    '/actions/log', { logs: [] },
  )
  const rows = data.logs ?? []
  // Shell executions (moved off the templates page, 2026-12-02): the
  // command-execution log lives here now, as a second section.
  // Source: GET /command-executions. Same columns as before.
  const executions = useLiveQuery<{ executions: Row[] }>('/command-executions', { executions: [] })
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
                      <td>
                        {t(lang, row.status === 'ok' ? 'statusOk' : 'failed')}
                      </td>
                      <td>{formatDateTimeInSystem(row.created_at, calendarSystem, lang)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        )}
      </div>
      <div className="col-span-full">
        <h3 className="chart-title">{t(lang, 'executions')}</h3>
        <LoadState loading={executions.loading} error={executions.error} onRetry={executions.retry} />
        {!executions.loading && !executions.error && (
          executions.data.executions.length === 0 ? (
            <EmptyState testId="command-executions-table-empty" />
          ) : (
            <div className="table-wrap">
              <table data-testid="command-executions-table">
                <thead>
                  <tr>
                    <th scope="col">{t(lang, 'name')}</th>
                    <th scope="col">{t(lang, 'device')}</th>
                    <th scope="col">{t(lang, 'service')}</th>
                    <th scope="col">{t(lang, 'mode')}</th>
                    <th scope="col">{t(lang, 'status')}</th>
                    <th scope="col">{t(lang, 'time')}</th>
                  </tr>
                </thead>
                <tbody>
                  {executions.data.executions.map((row, index) => (
                    <tr key={String(row.id ?? index)}>
                      <td>{String(row.template ?? '—')}</td>
                      <td className="key-cell">{String(row.device ?? '—')}</td>
                      <td className="key-cell">{String(row.service ?? '—')}</td>
                      <td>{row.mode === 'dry_run' ? t(lang, 'dryRun') : row.mode === 'execute' ? t(lang, 'modeExecute') : String(row.mode ?? '—')}</td>
                      <td>
                        <StatusPill
                          status={row.status === 'ok' ? 'active' : 'failed'}
                          label={t(lang, row.status === 'ok' ? 'statusOk' : 'failed')}
                        />
                      </td>
                      <td>{formatDateTimeInSystem(String(row.created_at ?? ''), calendarSystem, lang)}</td>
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
