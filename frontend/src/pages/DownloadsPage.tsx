import { useLiveQuery } from '../components/widgets'
import { useApp } from '../context'
import { formatDateInSystem, t, type Lang, type TranslationKey } from '../i18n'
import { EmptyState, LoadState, PageIntro } from './shared'
import { useState } from 'react'

const LOG_CATEGORIES = ['purchases', 'usage', 'shape', 'wallet', 'actions', 'errors', 'webhook'] as const

/** Log category codes shown as translated labels in the filter and
 * the table; genuinely unknown codes fall back to the raw value. */
const LOG_CATEGORY_LABEL: Record<string, TranslationKey> = {
  purchases: 'logCategoryPurchases',
  usage: 'logCategoryUsage',
  shape: 'logCategoryShape',
  wallet: 'logCategoryWallet',
  actions: 'logCategoryActions',
  errors: 'logCategoryErrors',
  webhook: 'logCategoryWebhook',
}

function logCategoryLabel(category: string, lang: Lang): string {
  const key = LOG_CATEGORY_LABEL[category]
  return key ? t(lang, key) : category
}

/** Downloads page (widgets round): the WHMCS module lives in its own
 * repo now (rzatkv/AutoDS-WHMCS, restructure 1.1.4) — the ZIP is no
 * longer built at build time from modules/whmcs (that tree was
 * deleted; the postbuild ZIP step is gone). The link below opens the
 * module repo; version comes from GET /whmcs/module/info. */
export function DownloadsPage() {
  const { lang, calendarSystem } = useApp()
  const { data, loading, error, retry } = useLiveQuery<{ version: string; filename: string; name: string }>(
    '/whmcs/module/info', { version: '1.1.4', filename: 'autods-whmcs-module-1.1.4.zip', name: 'AutoDS Traffic WHMCS Module' },
  )
  const href = 'https://github.com/rzatkv/AutoDS-WHMCS'
  // Module logs (brief §9.15): categorized, filterable — purchases,
  // usage, Shape applications, wallet, actions, errors, webhook.
  const [logCategory, setLogCategory] = useState('')
  const logParams = logCategory ? `?category=${logCategory}` : ''
  const logs = useLiveQuery<{ logs: Array<{ id: number; category: string; message: string; created_at: string }> }>(
    `/whmcs/module/logs${logParams}`, { logs: [] },
  )
  return (
    <>
      <PageIntro title={t(lang, 'downloads')} />
      <div className="col-span-full glass-card chart-card" data-testid="downloads-card">
        <LoadState loading={loading} error={error} onRetry={retry} />
        {!loading && !error && (
          <>
            <h3 className="chart-title">{t(lang, 'whmcsModule')}</h3>
            <p className="settings-meta">
              {t(lang, 'moduleVersion')}: <span data-testid="downloads-module-version">{data.version}</span>
            </p>
            <p>{t(lang, 'moduleDownloadHint')}</p>
            <p data-testid="downloads-ready" className="success-message">{t(lang, 'downloadReady')}</p>
            <a href={href} target="_blank" rel="noreferrer" data-testid="downloads-module-link"
              className="btn-primary">{t(lang, 'downloadModule')}</a>
          </>
        )}
      </div>
      <div className="col-span-full glass-card chart-card" data-testid="module-logs-card">
        <h3 className="chart-title">{t(lang, 'whmcsLogs')}</h3>
        <div className="toolbar">
          <select data-testid="module-logs-filter" value={logCategory}
            onChange={(event) => setLogCategory(event.target.value)}
            aria-label={t(lang, 'logCategory')}>
            <option value="">{t(lang, 'all')}</option>
            {LOG_CATEGORIES.map((category) => (
              <option key={category} value={category}>{logCategoryLabel(category, lang)}</option>
            ))}
          </select>
        </div>
        <LoadState loading={logs.loading} error={logs.error} onRetry={logs.retry} />
        {!logs.loading && !logs.error && (
          logs.data.logs.length === 0 ? (
            <EmptyState testId="module-logs-empty" label={t(lang, 'noLogs')} />
          ) : (
            <div className="table-wrap">
              <table data-testid="module-logs-table">
                <thead>
                  <tr>
                    <th scope="col">{t(lang, 'logCategory')}</th>
                    <th scope="col">{t(lang, 'message')}</th>
                    <th scope="col">{t(lang, 'time')}</th>
                  </tr>
                </thead>
                <tbody>
                  {logs.data.logs.map((row) => (
                    <tr key={row.id} data-testid="module-log-row">
                      {/* Round 3, item 14 — full-page defect audit
                          (user, 2026-12-01): on phones the date cell
                          wrapped mid-date ("2026-" / "11-20") because
                          the 3-column table is squeezed into ~350px
                          and the time cell had white-space: normal.
                          Dates and categories never wrap now; the
                          message column takes the remaining width and
                          wraps there, and long unbroken tokens
                          (service ids) break inside it instead of
                          forcing the table wider. */}
                      <td data-testid={`module-log-category-${row.category}`} style={{ whiteSpace: 'nowrap' }}>{logCategoryLabel(row.category, lang)}</td>
                      <td style={{ overflowWrap: 'anywhere' }}>{row.message}</td>
                      <td style={{ whiteSpace: 'nowrap' }}>{formatDateInSystem(row.created_at, calendarSystem, lang)}</td>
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
