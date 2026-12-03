import { useLiveQuery } from '../components/widgets'
import { useApp } from '../context'
import { formatBytes, formatDateInSystem, t } from '../i18n'
import { EmptyState, LoadState, PageIntro } from './shared'
import { useState } from 'react'

type ConsumedRow = {
  id: number; interface: string; ip: string; bytes_total: number
  service_public_id: string; created_at: string
}

/** All NfSen consumed traffic (widgets round): filterable by interface,
 * by a single IP and by an IP range. Source: GET /nfsen/consumed. */
export function ConsumedTrafficPage() {
  const { lang, calendarSystem } = useApp()
  const [iface, setIface] = useState('')
  const [ip, setIp] = useState('')
  const [ipStart, setIpStart] = useState('')
  const [ipEnd, setIpEnd] = useState('')
  const params = new URLSearchParams()
  if (iface) params.set('interface', iface)
  if (ip) params.set('ip', ip)
  if (ipStart) params.set('ip_start', ipStart)
  if (ipEnd) params.set('ip_end', ipEnd)
  const query = params.toString()
  const { data, loading, error, retry } = useLiveQuery<{ rows: ConsumedRow[] }>(
    `/nfsen/consumed${query ? `?${query}` : ''}`, { rows: [] },
  )
  const rows = data.rows ?? []
  return (
    <>
      <PageIntro title={t(lang, 'consumedTraffic')} />
      <div className="col-span-full">
        <div className="toolbar">
          <input data-testid="consumed-filter-interface" value={iface}
            onChange={(event) => setIface(event.target.value)}
            placeholder={t(lang, 'filterInterface')} className="search-input" />
          <input data-testid="consumed-filter-ip" value={ip}
            onChange={(event) => setIp(event.target.value)}
            placeholder={t(lang, 'filterIp')} className="search-input" />
          <input data-testid="consumed-filter-ip-start" value={ipStart}
            onChange={(event) => setIpStart(event.target.value)}
            placeholder={t(lang, 'ipStart')} className="search-input" />
          <input data-testid="consumed-filter-ip-end" value={ipEnd}
            onChange={(event) => setIpEnd(event.target.value)}
            placeholder={t(lang, 'ipEnd')} className="search-input" />
        </div>
        <LoadState loading={loading} error={error} onRetry={retry} />
        {!loading && !error && (
          rows.length === 0 ? (
            <EmptyState testId="consumed-traffic-empty" label={t(lang, 'noConsumedTraffic')} />
          ) : (
            <div className="table-wrap">
              <table data-testid="consumed-traffic-table">
                <thead>
                  <tr>
                    <th scope="col">{t(lang, 'interfaceName')}</th>
                    <th scope="col">{t(lang, 'filterIp')}</th>
                    <th scope="col">{t(lang, 'bytesConsumed')}</th>
                    <th scope="col">{t(lang, 'service')}</th>
                    <th scope="col">{t(lang, 'consumedAt')}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.id}>
                      <td>{row.interface}</td>
                      <td className="key-cell">{row.ip}</td>
                      <td className="nowrap">{formatBytes(row.bytes_total, lang)}</td>
                      <td className="key-cell">{row.service_public_id}</td>
                      <td>{formatDateInSystem(row.created_at, calendarSystem, lang)}</td>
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
