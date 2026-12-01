import { apiDelete, apiPost } from '../api'
import { useLiveQuery } from './widgets'
import { useApp } from '../context'
import { t, type Lang } from '../i18n'
import { useState } from 'react'

type ConnectedAccount = {
  provider: string
  linked: boolean
  handle: string | null
  linked_at: string | null
}

const PROVIDERS = ['telegram', 'google', 'github'] as const

/**
 * Connected accounts (social-row style): link/unlink
 * buttons for Telegram, Google and GitHub, connected / not-connected
 * status, directly under the 2FA section.
 *
 * Demo link only: the link call stores provider + linked_at + display
 * handle on the backend (mock-backed); NO real OAuth flow happens in
 * this round and the UI says so — nothing here implies a real OAuth
 * redirect.
 */
export function ConnectedAccountsSection({ lang }: { lang: Lang }) {
  const { user } = useApp()
  const { data, loading, error, retry } = useLiveQuery<{ accounts: ConnectedAccount[] }>(
    '/users/me/connected-accounts', { accounts: [] },
  )
  // Local overrides so link/unlink work in demo mode, where the mock
  // fallback returns the empty shape for this path until mock data is
  // wired: the server state wins whenever the API actually returns it.
  const [local, setLocal] = useState<Record<string, ConnectedAccount>>({})
  const [busy, setBusy] = useState('')
  const [notice, setNotice] = useState<string | null>(null)
  const [failed, setFailed] = useState<string | null>(null)

  const serverAccounts = data.accounts ?? []
  const accounts: ConnectedAccount[] = PROVIDERS.map((provider) => {
    const fromServer = serverAccounts.find((a) => a.provider === provider)
    const override = local[provider]
    if (override) return override
    return fromServer ?? { provider, linked: false, handle: null, linked_at: null }
  })

  async function link(provider: string) {
    setBusy(provider)
    setNotice(null)
    setFailed(null)
    try {
      const result = await apiPost<ConnectedAccount>(
        `/users/me/connected-accounts/${provider}/link`,
        { handle: user?.username || user?.email || 'demo' },
      )
      const row = result.data && typeof result.data === 'object' && 'linked' in result.data
        ? result.data
        : { provider, linked: true, handle: user?.username || null, linked_at: new Date().toISOString() }
      setLocal((prev) => ({ ...prev, [provider]: row }))
      setNotice(t(lang, 'accountLinked'))
      retry()
    } catch (err) {
      setFailed(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy('')
    }
  }

  async function unlink(provider: string) {
    setBusy(provider)
    setNotice(null)
    setFailed(null)
    try {
      await apiDelete(`/users/me/connected-accounts/${provider}`)
      setLocal((prev) => ({ ...prev, [provider]: { provider, linked: false, handle: null, linked_at: null } }))
      setNotice(t(lang, 'accountUnlinked'))
      retry()
    } catch (err) {
      setFailed(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy('')
    }
  }

  return (
    <section data-testid="connected-accounts-section" className="glass-card profile-card" aria-label={t(lang, 'connectedAccounts')}>
      <h3>{t(lang, 'connectedAccounts')}</h3>
      <p className="settings-meta">{t(lang, 'connectedAccountsHint')}</p>
      <p className="settings-meta">{t(lang, 'linkDemoNote')}</p>
      {loading && <p className="settings-meta">{t(lang, 'loading')}</p>}
      {error && <p role="alert" className="error-message">{t(lang, 'loadError')}: {error}</p>}
      {!loading && accounts.map((account) => (
        <div key={account.provider} className="connected-row">
          <div className="connected-provider">
            <span className="row-title">{account.provider === 'telegram' ? 'Telegram' : account.provider === 'github' ? 'GitHub' : 'Google'}</span>
            <span className={`status-pill ${account.linked ? 'status-active' : 'status-inactive'}`}>
              {account.linked ? t(lang, 'linked') : t(lang, 'notLinked')}
            </span>
            {account.handle && <span className="connected-handle">{account.handle}</span>}
          </div>
          {account.linked ? (
            <button
              type="button"
              data-testid={`unlink-${account.provider}`}
              className="btn-ghost"
              disabled={busy === account.provider}
              onClick={() => unlink(account.provider)}
            >
              {t(lang, 'unlinkAccount')}
            </button>
          ) : (
            <button
              type="button"
              data-testid={`link-${account.provider}`}
              className="btn-primary"
              disabled={busy === account.provider}
              onClick={() => link(account.provider)}
            >
              {t(lang, 'linkAccount')}
            </button>
          )}
        </div>
      ))}
      {notice && <p data-testid="connected-accounts-notice" className="success-message">{notice}</p>}
      {failed && <p data-testid="connected-accounts-error" role="alert" className="error-message">{t(lang, 'saveFailed')}: {failed}</p>}
    </section>
  )
}
