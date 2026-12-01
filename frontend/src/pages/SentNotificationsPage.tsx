import { useLiveQuery } from '../components/widgets'
import { useApp } from '../context'
import { formatDateTime, t } from '../i18n'
import { EmptyState, LoadState, PageIntro } from './shared'
import { useState } from 'react'

type SentRow = {
  id: number; server: string; owner: string; channel: string; time: string; status: string
}

/** Sent notifications (widgets round): list with filter + separation —
 * filter by channel / customer / status, separated by channel with a
 * count per channel. Source: GET /notifications/sent. */
export function SentNotificationsPage() {
  const { lang } = useApp()
  const [channel, setChannel] = useState('')
  const [owner, setOwner] = useState('')
  const [status, setStatus] = useState('')
  const params = new URLSearchParams()
  if (channel) params.set('channel', channel)
  if (owner) params.set('owner', owner)
  if (status) params.set('status', status)
  const query = params.toString()
  const { data, loading, error, retry } = useLiveQuery<{ items: SentRow[] }>(
    `/notifications/sent${query ? `?${query}` : ''}`, { items: [] },
  )
  const items = data.items ?? []
  const byChannel = new Map<string, SentRow[]>()
  for (const item of items) {
    const list = byChannel.get(item.channel) ?? []
    list.push(item)
    byChannel.set(item.channel, list)
  }
  return (
    <>
      <PageIntro title={t(lang, 'sentNotifications')} />
      <div className="col-span-full" data-testid="sent-notifications-list">
        <div className="toolbar">
          <label htmlFor="sent-channel" className="sr-only">{t(lang, 'filterChannel')}</label>
          <select id="sent-channel" data-testid="sent-filter-channel" value={channel}
            onChange={(event) => setChannel(event.target.value)}>
            <option value="">{t(lang, 'all')}</option>
            <option value="email">email</option>
            <option value="sms">sms</option>
            <option value="telegram">telegram</option>
            <option value="webhook">webhook</option>
          </select>
          <input data-testid="sent-filter-owner" value={owner}
            onChange={(event) => setOwner(event.target.value)}
            placeholder={t(lang, 'filterOwner')} className="search-input" />
          <select data-testid="sent-filter-status" value={status}
            onChange={(event) => setStatus(event.target.value)}
            aria-label={t(lang, 'filterStatus')}>
            <option value="">{t(lang, 'all')}</option>
            <option value="sent">{t(lang, 'sent')}</option>
            <option value="failed">{t(lang, 'failed')}</option>
          </select>
        </div>
        <LoadState loading={loading} error={error} onRetry={retry} />
        {!loading && !error && (
          items.length === 0 ? (
            <EmptyState testId="sent-notifications-empty" label={t(lang, 'noSentNotifications')} />
          ) : (
            [...byChannel.entries()].map(([ch, rows]) => (
              <div key={ch}>
                <h3 className="chart-title" data-testid={`sent-channel-${ch}`}>
                  {ch} · {rows.length}
                </h3>
                <div className="table-wrap">
                <table data-testid={`sent-notifications-table-${ch}`}>
                  <thead>
                    <tr>
                      <th scope="col">{t(lang, 'service')}</th>
                      <th scope="col">{t(lang, 'owner')}</th>
                      <th scope="col">{t(lang, 'channel')}</th>
                      <th scope="col">{t(lang, 'sentAt')}</th>
                      <th scope="col">{t(lang, 'status')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row) => (
                      <tr key={row.id}>
                        <td className="key-cell">{row.server}</td>
                        <td className="key-cell">{row.owner}</td>
                        <td>{row.channel}</td>
                        <td>{formatDateTime(row.time, lang)}</td>
                        <td>{t(lang, row.status === 'sent' ? 'sent' : 'failed')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                </div>
              </div>
            ))
          )
        )}
      </div>
    </>
  )
}
