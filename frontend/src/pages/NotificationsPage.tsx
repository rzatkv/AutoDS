import { RowDetailModal } from '../components/Modal'
import { useLiveQuery } from '../components/widgets'
import { useApp } from '../context'
import { formatDateTimeInSystem, t, type Lang, type TranslationKey } from '../i18n'
import { type Row } from './shared'
import { DataTable, EmptyState, LoadState, PageIntro } from './shared'
import { useState } from 'react'


export type SentNotification = {
  id: number; server: string; owner: string; channel: string; time: string; status: string
}

/** Channel codes (email/sms/telegram/webhook) shown as translated
 * labels; genuinely unknown codes fall back to the raw value. */
const CHANNEL_LABEL: Record<string, TranslationKey> = {
  email: 'channelEmail',
  sms: 'channelSms',
  telegram: 'channelTelegram',
  webhook: 'channelWebhook',
}

function channelLabel(channel: string, lang: Lang): string {
  const key = CHANNEL_LABEL[channel]
  return key ? t(lang, key) : channel
}

/** Normalize one sent-log row: the canned layer returns
 * {server, owner, channel, time, status} while the real backend
 * (GET /notifications/sent) returns {data:[{service_public_id, owner,
 * channel, status, sent_at, ...}]} — accept both. */
function normalizeSent(row: Record<string, unknown>): SentNotification {
  return {
    id: Number(row.id ?? 0),
    server: String(row.service_public_id ?? row.server ?? row.service_id ?? ''),
    owner: String(row.owner ?? ''),
    channel: String(row.channel ?? ''),
    time: String(row.sent_at ?? row.time ?? ''),
    status: String(row.status ?? ''),
  }
}

export function NotificationsPage() {
  const { lang, calendarSystem } = useApp()
  const [server, setServer] = useState('')
  const [owner, setOwner] = useState('')
  const [channel, setChannel] = useState('')
  const [status, setStatus] = useState('')
  // Only channel/status go to the server: the backend filters by
  // service_id (UUID), not by free-text server/owner names — those two
  // filter client-side below, so both modes behave the same.
  const params = new URLSearchParams()
  if (channel) params.set('channel', channel)
  if (status) params.set('status', status)
  const query = params.toString()
  const { data, loading, error, retry } = useLiveQuery<{ items?: SentNotification[]; data?: Array<Record<string, unknown>> }>(
    `/notifications/sent${query ? `?${query}` : ''}`, { items: [] },
  )
  const [selected, setSelected] = useState<Row | null>(null)
  // Sent log only: deactivated channels/items are no longer listed —
  // this is the list of notifications actually sent to each server's
  // owner, over every channel the system supports (email, SMS,
  // Telegram, webhook — the same CHANNEL_LABEL map the table renders),
  // with time and status.
  const serverLower = server.toLowerCase()
  const ownerLower = owner.toLowerCase()
  const items = (data.items ?? data.data ?? []).map((item) =>
    (item as SentNotification).server !== undefined && (item as SentNotification).time !== undefined
      ? item as SentNotification
      : normalizeSent(item as Record<string, unknown>),
  ).filter((item) =>
    (!serverLower || item.server.toLowerCase().includes(serverLower))
    && (!ownerLower || item.owner.toLowerCase().includes(ownerLower)),
  )
  const rows: Row[] = items.map((item) => ({
    [t(lang, 'filterServer')]: item.server,
    [t(lang, 'owner')]: item.owner,
    [t(lang, 'channel')]: channelLabel(item.channel, lang),
    [t(lang, 'sentAt')]: formatDateTimeInSystem(item.time, calendarSystem, lang),
    [t(lang, 'status')]: t(lang, item.status === 'sent' ? 'sent' : 'failed'),
  }))
  return (
    <>
      <PageIntro title={t(lang, 'notifications')} />
      <div className="col-span-full glass-card chart-card">
        <h3 className="chart-title">{t(lang, 'sentNotifications')}</h3>
        <div className="toolbar">
          <label className="settings-meta" htmlFor="sent-server">{t(lang, 'filterServer')}</label>
          <input id="sent-server" data-testid="sent-filter-server" value={server}
            onChange={(event) => setServer(event.target.value)}
            placeholder={t(lang, 'filterServer')} />
          <label className="settings-meta" htmlFor="sent-owner">{t(lang, 'filterOwner')}</label>
          <input id="sent-owner" data-testid="sent-filter-owner" value={owner}
            onChange={(event) => setOwner(event.target.value)}
            placeholder={t(lang, 'filterOwner')} />
          <label className="settings-meta" htmlFor="sent-channel">{t(lang, 'filterChannel')}</label>
          <select id="sent-channel" data-testid="sent-filter-channel" value={channel}
            onChange={(event) => setChannel(event.target.value)}>
            <option value="">{t(lang, 'all')}</option>
            <option value="email">{t(lang, 'channelEmail')}</option>
            <option value="sms">{t(lang, 'channelSms')}</option>
            <option value="telegram">{t(lang, 'channelTelegram')}</option>
            <option value="webhook">{t(lang, 'channelWebhook')}</option>
          </select>
          <label className="settings-meta" htmlFor="sent-status">{t(lang, 'filterStatus')}</label>
          <select id="sent-status" data-testid="sent-filter-status" value={status}
            onChange={(event) => setStatus(event.target.value)}>
            <option value="">{t(lang, 'all')}</option>
            <option value="sent">{t(lang, 'sent')}</option>
            <option value="failed">{t(lang, 'failed')}</option>
          </select>
        </div>
        <LoadState loading={loading} error={error} onRetry={retry} />
        {!loading && !error && (
          rows.length === 0 ? (
            <EmptyState testId="notifications-table-empty" label={t(lang, 'noSentNotifications')} />
          ) : (
            <DataTable
              rows={rows}
              testId="notifications-table"
              caption={t(lang, 'sentNotifications')}
              onRowClick={(row) => setSelected(row)}
            />
          )
        )}
      </div>
      {selected && (
        <RowDetailModal title={t(lang, 'notificationDetails')} row={selected} onClose={() => setSelected(null)} />
      )}
    </>
  )
}
