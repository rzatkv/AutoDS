import { useLiveQuery } from '../components/widgets'
import { useApp } from '../context'
import { formatDateInSystem, t } from '../i18n'
import { EmptyState, LoadState, PageIntro } from './shared'
import { useState } from 'react'

type PurchaseRow = {
  id: number; package: string; customer: string; service_public_id: string
  purchased_at: string; status: string
}

/** Purchased traffic (widgets round): package, customer, service,
 * date, status. No price: the panel never shows a traffic price
 * (user, 2026-11-30). Source: GET /traffic/purchased. */
export function PurchasedTrafficPage() {
  const { lang, calendarSystem } = useApp()
  const { data, loading, error, retry } = useLiveQuery<{ purchases: PurchaseRow[] }>(
    '/traffic/purchased', { purchases: [] },
  )
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState('')
  const q = search.trim().toLowerCase()
  const rows = (data.purchases ?? []).filter((row) =>
    (!q || row.customer.toLowerCase().includes(q) || row.package.toLowerCase().includes(q)
      || row.service_public_id.toLowerCase().includes(q))
    && (!status || row.status === status))
  return (
    <>
      <PageIntro title={t(lang, 'purchasedTraffic')} />
      <div className="col-span-full">
        <div className="toolbar">
          <input data-testid="purchased-search" value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={t(lang, 'search')} className="search-input" />
          <select data-testid="purchased-filter-status" value={status}
            onChange={(event) => setStatus(event.target.value)}
            aria-label={t(lang, 'filterStatus')}>
            <option value="">{t(lang, 'all')}</option>
            <option value="active">{t(lang, 'active')}</option>
            <option value="expired">{t(lang, 'statusNotRenewed')}</option>
          </select>
        </div>
        <LoadState loading={loading} error={error} onRetry={retry} />
        {!loading && !error && (
          rows.length === 0 ? (
            <EmptyState testId="purchased-traffic-empty" />
          ) : (
            <div className="table-wrap">
              <table data-testid="purchased-traffic-table">
                <thead>
                  <tr>
                    <th scope="col">{t(lang, 'package')}</th>
                    <th scope="col">{t(lang, 'customer')}</th>
                    <th scope="col">{t(lang, 'service')}</th>
                    <th scope="col">{t(lang, 'purchaseDate')}</th>
                    <th scope="col">{t(lang, 'purchaseStatus')}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.id}>
                      <td>{row.package}</td>
                      <td>{row.customer}</td>
                      <td className="key-cell">{row.service_public_id}</td>
                      <td>{formatDateInSystem(row.purchased_at, calendarSystem, lang)}</td>
                      <td>{t(lang, row.status === 'active' ? 'active' : 'statusNotRenewed')}</td>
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
