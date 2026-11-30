import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import QRCode from 'qrcode'
import { apiGet, apiPost } from '../api'
import { Modal } from './Modal'
import { t, type Lang, type TranslationKey } from '../i18n'

/**
 * Two-factor authentication (TOTP authenticator app ONLY — no SMS, no
 * email) for the Profile page, in the LMP Profile style: a glass card
 * with a status badge, a setup flow (QR + manual secret, confirm with
 * a code), recovery codes shown exactly once, and disable/regenerate
 * actions. The backend is Django + core/totp.py; the demo mode is
 * served by the mock branches in mockData.ts.
 */

type MeResponse = { totp_enabled?: boolean }
type SetupResponse = { otpauth_uri: string; secret: string }
type CodesResponse = { status?: string; recovery_codes?: string[] }

function isLockedError(err: unknown): boolean {
  return err instanceof Error && err.message.includes('423')
}

export function TwoFactorSection({ lang }: { lang: Lang }) {
  const [enabled, setEnabled] = useState<boolean | null>(null)
  const [setup, setSetup] = useState<{ uri: string; secret: string; qr: string } | null>(null)
  const [verifyCode, setVerifyCode] = useState('')
  const [disablePassword, setDisablePassword] = useState('')
  const [disableCode, setDisableCode] = useState('')
  const [regenCode, setRegenCode] = useState('')
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null)
  const [error, setError] = useState<TranslationKey | null>(null)
  const [notice, setNotice] = useState<TranslationKey | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let cancelled = false
    apiGet<MeResponse>('/auth/me')
      .then((result) => {
        if (!cancelled) setEnabled(!!result.data.totp_enabled)
      })
      .catch(() => {
        if (!cancelled) setEnabled(false)
      })
    return () => {
      cancelled = true
    }
  }, [])

  function fail(err: unknown) {
    setError(isLockedError(err) ? 'twofaTooMany' : 'twofaInvalidCode')
  }

  async function startSetup() {
    setError(null)
    setNotice(null)
    setBusy(true)
    try {
      const result = await apiPost<SetupResponse>('/auth/2fa/setup', {})
      const qr = await QRCode.toDataURL(result.data.otpauth_uri, { width: 200, margin: 1 }).catch(() => '')
      setSetup({ uri: result.data.otpauth_uri, secret: result.data.secret, qr })
    } catch (err) {
      fail(err)
    } finally {
      setBusy(false)
    }
  }

  async function confirmSetup(event: FormEvent) {
    event.preventDefault()
    if (!/^\d{6}$/.test(verifyCode)) {
      setError('twofaInvalidCode')
      return
    }
    setError(null)
    setBusy(true)
    try {
      const result = await apiPost<CodesResponse>('/auth/2fa/verify', { code: verifyCode })
      setRecoveryCodes(result.data.recovery_codes ?? [])
      setEnabled(true)
      setSetup(null)
      setVerifyCode('')
      setNotice('twofaEnabledOk')
    } catch (err) {
      fail(err)
    } finally {
      setBusy(false)
    }
  }

  async function disable(event: FormEvent) {
    event.preventDefault()
    if (!disablePassword || !/^\d{6}$/.test(disableCode)) {
      setError('twofaInvalidCode')
      return
    }
    setError(null)
    setBusy(true)
    try {
      await apiPost('/auth/2fa/disable', { password: disablePassword, code: disableCode })
      setEnabled(false)
      setDisablePassword('')
      setDisableCode('')
      setNotice('twofaDisabledOk')
    } catch (err) {
      fail(err)
    } finally {
      setBusy(false)
    }
  }

  async function regenerate(event: FormEvent) {
    event.preventDefault()
    if (!/^\d{6}$/.test(regenCode)) {
      setError('twofaInvalidCode')
      return
    }
    setError(null)
    setBusy(true)
    try {
      const result = await apiPost<CodesResponse>('/auth/2fa/recovery-codes/regenerate', { code: regenCode })
      setRecoveryCodes(result.data.recovery_codes ?? [])
      setRegenCode('')
    } catch (err) {
      fail(err)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section data-testid="twofa-section" className="glass-card profile-card" aria-label={t(lang, 'twofaTitle')}>
      <h3>{t(lang, 'twofaTitle')}</h3>
      <p className="hint">{t(lang, 'twofaDesc')}</p>
      {enabled === null ? (
        <p>{t(lang, 'loading')}</p>
      ) : (
        <p>
          <span className={enabled ? 'badge badge-accent' : 'badge'}>
            {t(lang, enabled ? 'twofaEnabled' : 'twofaDisabled')}
          </span>
        </p>
      )}
      {error && (
        <p data-testid="twofa-error" role="alert" className="error-message">
          {t(lang, error)}
        </p>
      )}
      {notice && (
        <p data-testid="twofa-notice" className="success-message">
          {t(lang, notice)}
        </p>
      )}
      {enabled === false && !setup && (
        <div className="toolbar">
          <button
            type="button"
            data-testid="twofa-setup-start"
            className="btn-primary"
            disabled={busy}
            onClick={startSetup}
          >
            {t(lang, 'twofaSetup')}
          </button>
        </div>
      )}
      {/* Popups round (user, 2026-11-30): the activation flow (QR +
          manual secret + confirm code) opens as a portaled modal like
          LMP's Profile 2FA setup — inline it pushed the whole card
          down the page on phones. Recovery codes stay inline in the
          card after success (LMP parity), as do disable/regenerate. */}
      {setup && (
        <Modal
          title={t(lang, 'twofaSetup')}
          onClose={() => { setSetup(null); setError(null); setVerifyCode('') }}
          testId="twofa-setup-modal"
        >
          <form className="profile-form" onSubmit={confirmSetup}>
            <p>{t(lang, 'twofaScanQr')}</p>
            {setup.qr ? (
              <img data-testid="twofa-qr" src={setup.qr} alt="QR" width={200} height={200} />
            ) : (
              <code className="key-cell">{setup.uri}</code>
            )}
            <p>{t(lang, 'twofaManualSecret')}</p>
            <code data-testid="twofa-secret" className="key-cell">
              {setup.secret}
            </code>
            <label className="field-label" htmlFor="twofa-verify-code">
              {t(lang, 'twofaEnterCode')}
            </label>
            <input
              id="twofa-verify-code"
              data-testid="twofa-verify-code"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={verifyCode}
              onChange={(event) => setVerifyCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
              required
            />
            {error && (
              <p data-testid="twofa-setup-error" role="alert" className="error-message">
                {t(lang, error)}
              </p>
            )}
            <div className="toolbar">
              <button type="submit" data-testid="twofa-verify-submit" className="btn-primary" disabled={busy}>
                {t(lang, 'twofaConfirmEnable')}
              </button>
              <button
                type="button"
                className="btn-ghost"
                onClick={() => {
                  setSetup(null)
                  setError(null)
                  setVerifyCode('')
                }}
              >
                {t(lang, 'cancel')}
              </button>
            </div>
          </form>
        </Modal>
      )}
      {enabled === true && (
        <>
          <form className="profile-form" onSubmit={disable}>
            <label className="field-label" htmlFor="twofa-disable-password">
              {t(lang, 'twofaCurrentPassword')}
            </label>
            <input
              id="twofa-disable-password"
              data-testid="twofa-disable-password"
              type="password"
              autoComplete="current-password"
              value={disablePassword}
              onChange={(event) => setDisablePassword(event.target.value)}
              required
            />
            <label className="field-label" htmlFor="twofa-disable-code">
              {t(lang, 'twofaCode')}
            </label>
            <input
              id="twofa-disable-code"
              data-testid="twofa-disable-code"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={disableCode}
              onChange={(event) => setDisableCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
              required
            />
            <div className="toolbar">
              <button type="submit" data-testid="twofa-disable-submit" className="btn-ghost" disabled={busy}>
                {t(lang, 'twofaDisable')}
              </button>
            </div>
          </form>
          <form className="profile-form" onSubmit={regenerate}>
            <label className="field-label" htmlFor="twofa-regen-code">
              {t(lang, 'twofaRegenerate')}
            </label>
            <input
              id="twofa-regen-code"
              data-testid="twofa-regen-code"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={regenCode}
              onChange={(event) => setRegenCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
              required
            />
            <div className="toolbar">
              <button type="submit" data-testid="twofa-regen-submit" className="btn-primary" disabled={busy}>
                {t(lang, 'twofaRegenerate')}
              </button>
            </div>
          </form>
        </>
      )}
      {recoveryCodes && (
        <div data-testid="twofa-recovery-codes">
          <h4>{t(lang, 'twofaBackupCodes')}</h4>
          <p className="hint">{t(lang, 'twofaBackupHint')}</p>
          <ul>
            {recoveryCodes.map((code) => (
              <li key={code}>
                <code>{code}</code>
              </li>
            ))}
          </ul>
          <div className="toolbar">
            <button type="button" data-testid="twofa-codes-saved" className="btn-primary" onClick={() => setRecoveryCodes(null)}>
              {t(lang, 'twofaSavedHint')}
            </button>
          </div>
        </div>
      )}
    </section>
  )
}

export default TwoFactorSection
