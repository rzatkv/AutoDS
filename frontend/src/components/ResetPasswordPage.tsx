import { useState } from 'react'
import type { FormEvent } from 'react'
import { apiPost } from '../api'
import { useApp } from '../context'
import { t, type TranslationKey } from '../i18n'

/**
 * Public password-reset page (#/reset-password?token=...). The token is
 * single-use and expires after 60 minutes; a wrong/expired token is
 * indistinguishable in the message. After a reset, 2FA (if enabled on
 * the account) is still required at login — the reset never disables it.
 */

function tokenFromHash(): string {
  const hash = window.location.hash || ''
  const query = hash.split('?')[1] || ''
  return new URLSearchParams(query).get('token') || ''
}

export function ResetPasswordPage() {
  const { lang, navigate } = useApp()
  const [token] = useState(tokenFromHash)
  const [next, setNext] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState<TranslationKey | null>(null)
  const [done, setDone] = useState(false)
  const [busy, setBusy] = useState(false)

  async function submit(event: FormEvent) {
    event.preventDefault()
    setError(null)
    if (next.length < 12 || /^\d+$/.test(next) || /^[A-Za-z]+$/.test(next)) {
      setError('passwordTooWeak')
      return
    }
    if (next !== confirm) {
      setError('passwordsDoNotMatch')
      return
    }
    setBusy(true)
    try {
      await apiPost('/auth/password/reset', { token, new_password: next })
      setDone(true)
    } catch (err) {
      const message = err instanceof Error ? err.message : ''
      setError(message.includes('429') ? 'loginBanned' : 'resetPasswordInvalid')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div data-testid="reset-password-page" className="login-container">
      <div className="login-layout">
        <form className="login-form login-anim" onSubmit={submit} data-testid="reset-password-form">
          <h1>{t(lang, 'resetPasswordTitle')}</h1>
          <p className="login-subtitle">{t(lang, 'resetPasswordHint')}</p>
          {!token && (
            <p data-testid="reset-invalid" role="alert" className="error-message">
              {t(lang, 'resetPasswordInvalid')}
            </p>
          )}
          {done ? (
            <>
              <p data-testid="reset-ok" className="success-message">{t(lang, 'resetPasswordOk')}</p>
              <button type="button" data-testid="reset-back-login" className="btn-primary"
                onClick={() => navigate('login')}>
                {t(lang, 'twofaBack')}
              </button>
            </>
          ) : (
            <>
              <div className="form-group">
                <label htmlFor="reset-new">{t(lang, 'newPassword')}</label>
                <input id="reset-new" data-testid="reset-new" type="password" value={next}
                  autoComplete="new-password" required minLength={12}
                  onChange={(event) => setNext(event.target.value)} />
              </div>
              <div className="form-group">
                <label htmlFor="reset-confirm">{t(lang, 'confirmNewPassword')}</label>
                <input id="reset-confirm" data-testid="reset-confirm" type="password" value={confirm}
                  autoComplete="new-password" required minLength={12}
                  onChange={(event) => setConfirm(event.target.value)} />
              </div>
              {error && <p data-testid="reset-error" role="alert" className="error-message">{t(lang, error)}</p>}
              <button data-testid="reset-submit" type="submit" className="btn-primary" disabled={busy || !token}>
                {t(lang, 'resetPassword')}
              </button>
            </>
          )}
        </form>
      </div>
    </div>
  )
}
