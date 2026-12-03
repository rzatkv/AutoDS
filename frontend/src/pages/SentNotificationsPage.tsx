import { DatePicker } from '../components/DatePicker'
import { useLiveQuery } from '../components/widgets'
import { useApp } from '../context'
import { formatDateTime, formatDateTimeInSystem, isValidIsoDate, t, type Lang, type TranslationKey } from '../i18n'
import { EmptyState, LoadState, PageIntro } from './shared'
import { useState } from 'react'

/** User-facing label for a channel code (email / sms / …): the
 * stored code is never shown raw. Unknown codes fall back to the
 * code itself so a new backend channel still renders. */
const CHANNEL_LABEL: Record<string, TranslationKey> = {
  email: 'channelEmail', sms: 'channelSms', telegram: 'channelTelegram', webhook: 'channelWebhook',
}
function channelLabel(value: unknown, lang: Lang): string {
  if (typeof value !== 'string' || !value) return '—'
  const key = CHANNEL_LABEL[value]
  return key ? t(lang, key) : value
}

type SentRow = {
  id: number; server: string; owner: string; channel: string; time: string; status: string
}

/** Sent notifications: one tab per channel (email/sms in the demo),
 * each tab its own table, with a search box and owner/status/date
 * filters above the tabs. The channel is picked by tab now, so the old
 * channel select is gone; owner/status still filter server-side.
 * Source: GET /notifications/sent. */
export function SentNotificationsPage() {
  const { lang, calendarSystem } = useApp()
  const [search, setSearch] = useState('')
  const [owner, setOwner] = useState('')
  const [status, setStatus] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [activeChannel, setActiveChannel] = useState('')
  const params = new URLSearchParams()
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
  const channels = [...byChannel.keys()]
  const channel = activeChannel && byChannel.has(activeChannel) ? activeChannel : channels[0] ?? ''
  // Client-side filters inside the active tab: free-text search over
  // service/owner/status/date, plus a date range on the sent date.
  const q = search.trim().toLowerCase()
  // Date filters are DatePickers now: they only ever emit a valid
  // Gregorian ISO date (or '' when cleared), so a half-typed or
  // invalid date is treated as no bound, not as a filter. The
  // isValidIsoDate guard below stays as defence-in-depth.
  const fromDate = isValidIsoDate(from) ? from : ''
  const toDate = isValidIsoDate(to) ? to : ''
  const rows = (byChannel.get(channel) ?? []).filter((row) => {
    // Search haystack (NOT a display): it keeps the legacy
    // Gregorian formatDateTime on purpose, so searching by a Gregorian
    // date string still matches — the displayed time below follows the
    // admin's calendar system instead.
    const haystack = [row.server, row.owner, row.channel, channelLabel(row.channel, lang), row.status, formatDateTime(row.time, lang)].join(' ').toLowerCase()
    const day = row.time.slice(0, 10)
    return (!q || haystack.includes(q))
      && (!fromDate || day >= fromDate)
      && (!toDate || day <= toDate)
  })
  return (
    <>
      <PageIntro title={t(lang, 'sentNotifications')} />
      <div className="col-span-full" data-testid="sent-notifications-list">
        <div className="toolbar">
          <label htmlFor="sent-search" className="sr-only">{t(lang, 'search')}</label>
          <input id="sent-search" data-testid="sent-search" value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={t(lang, 'sentSearchPlaceholder')} className="search-input" />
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
          <label htmlFor="sent-from" className="settings-meta">{t(lang, 'dateFrom')}</label>
          <DatePicker id="sent-from" testId="sent-filter-from" value={from} onChange={setFrom}
            lang={lang} initialSystem={calendarSystem} ariaLabel={t(lang, 'dateFrom')}
            placeholder={t(lang, 'dateIsoPlaceholder')} />
          <label htmlFor="sent-to" className="settings-meta">{t(lang, 'dateTo')}</label>
          <DatePicker id="sent-to" testId="sent-filter-to" value={to} onChange={setTo}
            lang={lang} initialSystem={calendarSystem} ariaLabel={t(lang, 'dateTo')}
            placeholder={t(lang, 'dateIsoPlaceholder')} />
        </div>
        <LoadState loading={loading} error={error} onRetry={retry} />
        {!loading && !error && (
          items.length === 0 ? (
            <EmptyState testId="sent-notifications-empty" label={t(lang, 'noSentNotifications')} />
          ) : (
            <>
              <div className="docs-tabs" role="tablist" aria-label={t(lang, 'filterChannel')}>
                {channels.map((ch) => (
                  <button key={ch} type="button" role="tab" aria-selected={channel === ch}
                    data-testid={`sent-tab-${ch}`}
                    className={`docs-tab${channel === ch ? ' active' : ''}`}
                    onClick={() => setActiveChannel(ch)}>
                    {channelLabel(ch, lang)} · {(byChannel.get(ch) ?? []).length}
                  </button>
                ))}
              </div>
              {rows.length === 0 ? (
                <EmptyState testId="sent-notifications-empty" label={t(lang, 'noSentNotifications')} />
              ) : (
                <div className="table-wrap">
                  <table data-testid={`sent-notifications-table-${channel}`}>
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
                          <td>{channelLabel(row.channel, lang)}</td>
                          <td>{formatDateTimeInSystem(row.time, calendarSystem, lang)}</td>
                          <td>{t(lang, row.status === 'sent' ? 'sent' : 'failed')}</td>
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
