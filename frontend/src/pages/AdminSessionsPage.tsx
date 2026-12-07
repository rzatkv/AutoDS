import { useState } from 'react'
import { ConfirmDialog } from '../components/Modal'
import { useLiveQuery } from '../components/widgets'
import { useApp } from '../context'
import { formatDateTimeInSystem, t, type TranslationKey } from '../i18n'
import { usePermissions } from './RolesPage'
import { EmptyState, LoadState, PageIntro } from './shared'
import {
  adminTerminateSession, adminTerminateUserSessions,
  sessionDeviceLabel, type AdminSession,
} from '../sessions'

/**
 * Admin sessions (round 18): ALL users' active sessions, admin role
 * ONLY. Search filters by username (?user=, same as the backend
 * contract). Actions: terminate any single session, or terminate ALL
 * sessions of one user. Never displays tokens or secrets — the API
 * carries none. Non-admins never see the nav link (Layout) and land
 * on the access-denied state here.
 */
export function AdminSessionsPage() {
  const { lang, calendarSystem } = useApp()
  const { isAdmin } = usePermissions()
  const [user, setUser] = useState('')
  const [confirmOne, setConfirmOne] = useState<AdminSession | null>(null)
  const [confirmUser, setConfirmUser] = useState<{ id: number; username: string } | null>(null)
  const [notice, setNotice] = useState<TranslationKey | null>(null)
  const [fail, setFail] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const query = user.trim() ? `?user=${encodeURIComponent(user.trim())}` : ''
  const { data, loading, error, retry } = useLiveQuery<{ sessions: AdminSession[] }>(
    `/auth/sessions/admin${query}`, { sessions: [] },
  )
  const sessions = data.sessions ?? []

  async function terminateOne(session: AdminSession) {
    setConfirmOne(null)
    setFail(null)
    setNotice(null)
    setBusy(true)
    try {
      await adminTerminateSession(session.id)
      setNotice('sessionTerminated')
      retry()
    } catch (err) {
      setFail(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  async function terminateUser(target: { id: number; username: string }) {
    setConfirmUser(null)
    setFail(null)
    setNotice(null)
    setBusy(true)
    try {
      await adminTerminateUserSessions(target.id)
      setNotice('sessionUserTerminated')
      retry()
    } catch (err) {
      setFail(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  // The search box is client state; the list itself is fetched with
  // ?user= — the canned layer filters server-side-style, and the real
  // backend does the same.
  if (!isAdmin) {
    return (
      <>
        <PageIntro title={t(lang, 'adminSessions')} />
        <div className="col-span-full">
          <p data-testid="admin-sessions-denied" role="alert" className="error-state">
            {t(lang, 'sessionAccessDenied')}
          </p>
        </div>
      </>
    )
  }

  return (
    <>
      <PageIntro title={t(lang, 'adminSessions')} note={t(lang, 'adminSessionsDesc')} />
      <div className="col-span-full glass-card chart-card">
        <div className="toolbar">
          <label className="settings-meta" htmlFor="admin-sessions-search">{t(lang, 'sessionUser')}</label>
          <input
            id="admin-sessions-search"
            data-testid="admin-sessions-search"
            type="search"
            value={user}
            onChange={(event) => setUser(event.target.value)}
            placeholder={t(lang, 'sessionSearchUser')}
          />
        </div>
        <LoadState loading={loading} error={error} onRetry={retry} />
        {!loading && !error && sessions.length === 0 && (
          <EmptyState testId="admin-sessions-empty" label={t(lang, 'sessionNoSessions')} />
        )}
        {!loading && !error && sessions.length > 0 && (
          <div className="table-wrap">
            <table data-testid="admin-sessions-table">
              <caption className="table-caption">{t(lang, 'adminSessions')}</caption>
              <thead>
                <tr>
                  <th scope="col">{t(lang, 'sessionUser')}</th>
                  <th scope="col">{t(lang, 'device')}</th>
                  <th scope="col">{t(lang, 'sessionIpAddress')}</th>
                  <th scope="col">{t(lang, 'sessionLoginAt')}</th>
                  <th scope="col">{t(lang, 'sessionLastActive')}</th>
                  <th scope="col"><span className="sr-only">{t(lang, 'details')}</span></th>
                </tr>
              </thead>
              <tbody>
                {sessions.map((session) => (
                  <tr key={String(session.id)} data-testid="admin-session-row">
                    <td>{session.user?.username ?? '—'}</td>
                    <td>{sessionDeviceLabel(session)}</td>
                    <td>
                      <span dir="ltr">{session.ip ?? '—'}</span>
                      {session.location ? ` · ${session.location}` : ''}
                    </td>
                    <td>{formatDateTimeInSystem(session.login_at, calendarSystem, lang)}</td>
                    <td>{formatDateTimeInSystem(session.last_active_at, calendarSystem, lang)}</td>
                    <td>
                      <button
                        type="button"
                        data-testid={`admin-session-terminate-${session.id}`}
                        className="btn-ghost btn-compact"
                        disabled={busy}
                        onClick={() => setConfirmOne(session)}
                      >
                        {t(lang, 'sessionTerminate')}
                      </button>
                      <button
                        type="button"
                        data-testid={`admin-session-terminate-user-${session.id}`}
                        className="btn-ghost btn-compact"
                        disabled={busy}
                        onClick={() => session.user && setConfirmUser(session.user)}
                      >
                        {t(lang, 'sessionTerminateUser')}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {notice && (
          <p data-testid="admin-sessions-notice" className="success-message">{t(lang, notice)}</p>
        )}
        {fail && (
          <p data-testid="admin-sessions-error" role="alert" className="error-message">{fail}</p>
        )}
      </div>
      {confirmOne && (
        <ConfirmDialog
          title={t(lang, 'sessionTerminate')}
          message={t(lang, 'confirmTerminateSession')}
          confirmLabel={t(lang, 'sessionTerminate')}
          onCancel={() => setConfirmOne(null)}
          onConfirm={() => { void terminateOne(confirmOne) }}
        />
      )}
      {confirmUser && (
        <ConfirmDialog
          title={t(lang, 'sessionTerminateUser')}
          message={t(lang, 'confirmTerminateUser')}
          confirmLabel={t(lang, 'sessionTerminateUser')}
          onCancel={() => setConfirmUser(null)}
          onConfirm={() => { void terminateUser(confirmUser) }}
        />
      )}
    </>
  )
}
