import { useState } from 'react'
import type { FormEvent } from 'react'
import { apiPost } from '../api'
import { Modal } from './Modal'
import { t, type Lang, type TranslationKey } from '../i18n'

/**
 * Change password for the Profile page (LMP Profile style: glass card).
 * The backend endpoint already existed (POST /auth/change-password,
 * current password + the 12-char mixed policy, other sessions revoked);
 * this is the UI that was missing. A wrong current password counts
 * toward the brute-force thresholds, like a wrong login password.
 *
 * Popups round (user, 2026-11-30): the Profile grid cell holds a
 * gradient trigger card now; the FORM opens as a portaled modal
 * (backdrop / Escape / × close). The form logic is unchanged — only
 * its container moved into the modal. DOM order stays profile → 2FA
 * → connected → change password, and the trigger keeps the
 * change-password grid cell (data-testid + grid-area).
 */

function ChangePasswordForm({ lang }: { lang: Lang }) {
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState<TranslationKey | null>(null)
  const [notice, setNotice] = useState<TranslationKey | null>(null)
  const [busy, setBusy] = useState(false)

  function policyError(password: string): TranslationKey | null {
    if (password.length < 12) return 'passwordTooWeak'
    if (/^\d+$/.test(password) || /^[A-Za-z]+$/.test(password)) return 'passwordTooWeak'
    return null
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    setError(null)
    setNotice(null)
    const weak = policyError(next)
    if (weak) {
      setError(weak)
      return
    }
    if (next !== confirm) {
      setError('passwordsDoNotMatch')
      return
    }
    setBusy(true)
    try {
      await apiPost('/auth/change-password', { current_password: current, new_password: next })
      setNotice('passwordChangedOk')
      setCurrent('')
      setNext('')
      setConfirm('')
    } catch (err) {
      const message = err instanceof Error ? err.message : ''
      setError(message.includes('429') ? 'loginBanned' : 'passwordWrongCurrent')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="profile-form" onSubmit={submit}>
      <label className="field-label" htmlFor="change-current">{t(lang, 'twofaCurrentPassword')}</label>
      <input id="change-current" data-testid="change-current" type="password" value={current}
        autoComplete="current-password" required
        onChange={(event) => setCurrent(event.target.value)} />
      <label className="field-label" htmlFor="change-new">{t(lang, 'newPassword')}</label>
      <input id="change-new" data-testid="change-new" type="password" value={next}
        autoComplete="new-password" required minLength={12}
        onChange={(event) => setNext(event.target.value)} />
      <label className="field-label" htmlFor="change-confirm">{t(lang, 'confirmNewPassword')}</label>
      <input id="change-confirm" data-testid="change-confirm" type="password" value={confirm}
        autoComplete="new-password" required minLength={12}
        onChange={(event) => setConfirm(event.target.value)} />
      {error && <p data-testid="change-error" role="alert" className="error-message">{t(lang, error)}</p>}
      {notice && <p data-testid="change-ok" className="success-message">{t(lang, notice)}</p>}
      <button data-testid="change-submit" type="submit" className="btn-primary" disabled={busy}>
        {t(lang, 'changePassword')}
      </button>
    </form>
  )
}

export function ChangePasswordSection({ lang }: { lang: Lang }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <section
        data-testid="change-password-section"
        className="glass-card profile-card profile-trigger-card"
        aria-label={t(lang, 'changePasswordTitle')}
      >
        <h3>{t(lang, 'changePasswordTitle')}</h3>
        <p className="muted-text">{t(lang, 'changePasswordDesc')}</p>
        <button
          type="button"
          data-testid="change-password-open"
          className="btn-primary profile-trigger-btn"
          onClick={() => setOpen(true)}
        >
          {t(lang, 'changePassword')}
        </button>
      </section>
      {open && (
        <Modal title={t(lang, 'changePasswordTitle')} onClose={() => setOpen(false)} testId="change-password-modal">
          <ChangePasswordForm lang={lang} />
        </Modal>
      )}
    </>
  )
}
