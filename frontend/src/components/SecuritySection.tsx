import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { apiGet, apiPost, apiPut } from '../api'
import { useApp } from '../context'
import { formatDateTimeInSystem, t, type Lang, type TranslationKey } from '../i18n'

/**
 * Sign-in security for the Settings page (admin-only): the brute-force
 * policy (wrong passwords before an IP ban + ban duration in minutes)
 * and the list of currently banned IPs with a manual unban button.
 * Bans and policy changes are audit-logged on the backend
 * (auth.ip_banned / auth.ip_unbanned / auth.security_settings.updated)
 * and surface in the Audit log page. Non-admins never see this section:
 * /auth/me decides (roles include admin/super_admin, or the
 * settings.manage permission).
 */

type MeResponse = { roles?: string[]; permissions?: string[] }
type SettingsResponse = { max_failures: number; lock_minutes: number }
type Ban = { ip: string; banned_until: string; reason: string; identifier: string | null; created_at: string }

export function SecuritySection({ lang }: { lang: Lang }) {
  // Ban-until times follow the admin's calendar_system from the app
  // state (same value as the header popover and the Settings >
  // General control).
  const { calendarSystem } = useApp()
  const [allowed, setAllowed] = useState<boolean | null>(null)
  const [bans, setBans] = useState<Ban[]>([])
  const [maxFailures, setMaxFailures] = useState('')
  const [lockMinutes, setLockMinutes] = useState('')
  const [error, setError] = useState<TranslationKey | null>(null)
  const [notice, setNotice] = useState<TranslationKey | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let cancelled = false
    apiGet<MeResponse>('/auth/me')
      .then((result) => {
        if (cancelled) return
        const roles = result.data.roles || []
        const perms = result.data.permissions || []
        const isAdmin = roles.includes('admin') || roles.includes('super_admin')
          || perms.includes('settings.manage')
        setAllowed(isAdmin)
        if (!isAdmin) return
        return apiGet<SettingsResponse>('/auth/security/settings')
          .then((s) => {
            if (cancelled) return
            setMaxFailures(String(s.data.max_failures))
            setLockMinutes(String(s.data.lock_minutes))
          })
          .then(() => apiGet<Ban[]>('/auth/security/bans'))
          .then((b) => {
            if (!cancelled) setBans(b.data)
          })
      })
      .catch(() => {
        if (!cancelled) setAllowed(false)
      })
    return () => {
      cancelled = true
    }
  }, [])

  async function save(event: FormEvent) {
    event.preventDefault()
    setError(null)
    setNotice(null)
    const failures = Number(maxFailures)
    const minutes = Number(lockMinutes)
    if (!Number.isInteger(failures) || failures < 1 || failures > 100
      || !Number.isInteger(minutes) || minutes < 1 || minutes > 1440) {
      setError('saveFailed')
      return
    }
    setBusy(true)
    try {
      await apiPut<SettingsResponse>('/auth/security/settings/update', {
        max_failures: failures, lock_minutes: minutes,
      })
      setNotice('securitySavedOk')
    } catch {
      setError('saveFailed')
    } finally {
      setBusy(false)
    }
  }

  async function unban(ip: string) {
    setError(null)
    setNotice(null)
    try {
      await apiPost('/auth/security/bans/unban', { ip })
      setBans((list) => list.filter((b) => b.ip !== ip))
      setNotice('unbanOk')
    } catch {
      setError('saveFailed')
    }
  }

  if (allowed !== true) return null

  return (
    <section data-testid="security-section" className="glass-card chart-card" aria-label={t(lang, 'securityTitle')}>
      <h3 className="chart-title">
        <span className="chart-title-label">{t(lang, 'securityTitle')}</span>
      </h3>
      <p className="muted-text">{t(lang, 'securityDesc')}</p>
      <form className="settings-form" onSubmit={save}>
        <div className="form-group">
          <label htmlFor="security-max-failures">{t(lang, 'maxFailures')}</label>
          <input id="security-max-failures" data-testid="security-max-failures" type="number"
            min={1} max={100} value={maxFailures}
            onChange={(event) => setMaxFailures(event.target.value)} />
        </div>
        <div className="form-group">
          <label htmlFor="security-lock-minutes">{t(lang, 'lockMinutes')}</label>
          <input id="security-lock-minutes" data-testid="security-lock-minutes" type="number"
            min={1} max={1440} value={lockMinutes}
            onChange={(event) => setLockMinutes(event.target.value)} />
        </div>
        {error && <p data-testid="security-error" role="alert" className="error-message">{t(lang, error)}</p>}
        {notice && <p data-testid="security-ok" className="success-message">{t(lang, notice)}</p>}
        <button data-testid="security-save" type="submit" className="btn-primary" disabled={busy}>
          {t(lang, 'saveSecurity')}
        </button>
      </form>
      <h4>{t(lang, 'bannedIps')}</h4>
      {bans.length === 0 ? (
        <p data-testid="security-bans-empty" className="muted-text">{t(lang, 'bannedIpsEmpty')}</p>
      ) : (
        <ul data-testid="security-bans-list" className="bans-list">
          {bans.map((ban) => (
            <li key={ban.ip} data-testid="security-ban-row" className="ban-row">
              <span className="ban-ip">{ban.ip}</span>
              <span className="muted-text">
                {t(lang, 'bannedUntil')} {formatDateTimeInSystem(ban.banned_until, calendarSystem, lang)}
                {ban.identifier ? ` · ${ban.identifier}` : ''}
              </span>
              <button type="button" data-testid={`security-unban-${ban.ip}`} className="btn-secondary"
                onClick={() => unban(ban.ip)}>
                {t(lang, 'unban')}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
