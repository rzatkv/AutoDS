import { useState } from 'react'
import { ConfirmDialog } from './Modal'
import { useLiveQuery } from './widgets'
import { useApp } from '../context'
import { formatDateTimeInSystem, t, type Lang, type TranslationKey } from '../i18n'
import {
  sessionDeviceLabel, terminateOtherSessions, terminateSession,
  type AuthSession,
} from '../sessions'

/**
 * Active sessions (round 18, Telegram Settings → Devices style) on
 * the Profile page: every device signed in with this account, the
 * current one marked «این دستگاه», with per-row terminate and
 * «پایان همه‌ی نشست‌های دیگر». A session without a location shows
 * its IP only — a location is never invented. Terminating the current
 * session signs the user out (the backend kills the token; the client
 * clears its local auth state and lands on login).
 */
export function ActiveSessionsSection({ lang }: { lang: Lang }) {
  const { calendarSystem, signOut } = useApp()
  const { data, loading, error, retry } = useLiveQuery<{ sessions: AuthSession[] }>(
    '/auth/sessions', { sessions: [] },
  )
  const [confirmOne, setConfirmOne] = useState<AuthSession | null>(null)
  const [confirmOthers, setConfirmOthers] = useState(false)
  const [notice, setNotice] = useState<TranslationKey | null>(null)
  const [fail, setFail] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const sessions = data.sessions ?? []
  const others = sessions.filter((s) => !s.is_current)

  async function terminateOne(session: AuthSession) {
    setConfirmOne(null)
    setFail(null)
    setNotice(null)
    setBusy(true)
    try {
      await terminateSession(session.id)
      if (session.is_current) {
        // The current session is gone server-side; drop the local
        // auth state too so the (now dead) token is never reused.
        signOut()
        return
      }
      setNotice('sessionTerminated')
      retry()
    } catch (err) {
      setFail(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  async function terminateOthers() {
    setConfirmOthers(false)
    setFail(null)
    setNotice(null)
    setBusy(true)
    try {
      await terminateOtherSessions()
      setNotice('sessionsOthersTerminated')
      retry()
    } catch (err) {
      setFail(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section data-testid="active-sessions-section" className="glass-card profile-card" aria-label={t(lang, 'activeSessions')}>
      <h3>{t(lang, 'activeSessions')}</h3>
      <p className="hint">{t(lang, 'sessionsDesc')}</p>
      {loading && <p>{t(lang, 'loading')}</p>}
      {error && (
        <p data-testid="active-sessions-error" role="alert" className="error-message">
          {t(lang, 'loadError')}: {error}
        </p>
      )}
      {!loading && !error && sessions.length === 0 && (
        <p data-testid="active-sessions-empty" className="muted-text">{t(lang, 'sessionNoSessions')}</p>
      )}
      {!loading && !error && sessions.length > 0 && (
        <ul data-testid="active-sessions-list" className="sessions-list">
          {sessions.map((session) => (
            <li key={String(session.id)} data-testid="active-session-row" className="session-row">
              <div className="session-row-head">
                <span className="session-device">{sessionDeviceLabel(session)}</span>
                {session.is_current && (
                  <span className="badge badge-accent">{t(lang, 'thisDevice')}</span>
                )}
              </div>
              <div className="session-meta">
                <span>
                  {t(lang, 'sessionIpAddress')}: <span className="session-ip" dir="ltr">{session.ip ?? '—'}</span>
                  {session.location ? ` · ${session.location}` : ''}
                </span>
                <span>
                  {t(lang, 'sessionLoginAt')}: {formatDateTimeInSystem(session.login_at, calendarSystem, lang)}
                </span>
                <span>
                  {t(lang, 'sessionLastActive')}: {formatDateTimeInSystem(session.last_active_at, calendarSystem, lang)}
                </span>
              </div>
              <button
                type="button"
                data-testid={`session-terminate-${session.id}`}
                className="btn-ghost"
                disabled={busy}
                onClick={() => setConfirmOne(session)}
              >
                {t(lang, 'sessionTerminate')}
              </button>
            </li>
          ))}
        </ul>
      )}
      {!loading && !error && others.length > 0 && (
        <div className="toolbar">
          <button
            type="button"
            data-testid="sessions-terminate-others"
            className="btn-primary"
            disabled={busy}
            onClick={() => setConfirmOthers(true)}
          >
            {t(lang, 'sessionTerminateOthers')}
          </button>
        </div>
      )}
      {notice && (
        <p data-testid="active-sessions-notice" className="success-message">{t(lang, notice)}</p>
      )}
      {fail && (
        <p data-testid="active-sessions-error" role="alert" className="error-message">{fail}</p>
      )}
      {confirmOne && (
        <ConfirmDialog
          title={t(lang, 'sessionTerminate')}
          message={confirmOne.is_current ? t(lang, 'confirmTerminateCurrent') : t(lang, 'confirmTerminateSession')}
          confirmLabel={t(lang, 'sessionTerminate')}
          onCancel={() => setConfirmOne(null)}
          onConfirm={() => { void terminateOne(confirmOne) }}
        />
      )}
      {confirmOthers && (
        <ConfirmDialog
          title={t(lang, 'sessionTerminateOthers')}
          message={t(lang, 'confirmTerminateOthers')}
          confirmLabel={t(lang, 'sessionTerminateOthers')}
          onCancel={() => setConfirmOthers(false)}
          onConfirm={() => { void terminateOthers() }}
        />
      )}
    </section>
  )
}
