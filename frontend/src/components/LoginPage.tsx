import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { Activity, Bell, FileText, Terminal } from 'lucide-react'
import { apiPost } from '../api'
import { DEMO_TOKEN, DEMO_USER, isDemoMode } from '../config'
import { demoPassword, mockTwoFaEnabled } from '../mockData'
import { useApp } from '../context'
import { LanguageToggle, ThemeToggle } from './Layout'
import { Modal } from './Modal'

/**
 * Demo-login page in LMP's Login.js style: gradient orbs, glass card,
 * gradient hero with rotating feature slides, branding, inputs and a
 * gradient submit button — plus the demo credentials shown on the
 * page, like LMP's demo login (demo@demo.com / demo1234).
 *
 * Bilingual labels are literals in this file by design — src/i18n.ts
 * belongs to another track. There is no "Enter the demo" button
 * anywhere on this page.
 */

/** Demo credentials (mock data only, no secret — mirrors LMP's demo login). */
export const DEMO_EMAIL = 'demo@autods.local'
export const DEMO_PASSWORD = 'demo1234'

const LABELS = {
  fa: {
    appName: 'خودکارسازی ترافیک',
    subtitle: 'مدیریت ترافیک سرورهای اختصاصی',
    title: 'ورود به پنل مدیریت',
    email: 'رایانامه',
    password: 'رمز عبور',
    signIn: 'ورود',
    invalidCredentials: 'نام کاربری یا رمز عبور نادرست است',
    banned: 'تلاش‌های ناموفق زیاد بود؛ کمی بعد دوباره تلاش کنید.',
    forgotPassword: 'رمز عبور را فراموش کرده‌ام',
    forgotPasswordHint: 'ایمیل حساب را وارد کنید؛ اگر حسابی با این ایمیل باشد، لینک بازنشانی فرستاده می‌شود.',
    forgotPasswordSent: 'اگر حسابی با این ایمیل باشد، لینک بازنشانی فرستاده شد.',
    sendResetLink: 'ارسال لینک بازنشانی',
    resetDemoLink: 'لینک بازنشانی دمو (ایمیل واقعی فرستاده نمی‌شود):',
    twofaLoginTitle: 'کد تأیید را وارد کنید',
    twofaLoginHint: 'کد ۶ رقمی اپ احراز هویت را وارد کنید.',
    twofaBackupLoginHint: 'یکی از کدهای پشتیبان را وارد کنید.',
    twofaCode: 'کد تأیید',
    twofaInvalidCode: 'کد نادرست است',
    twofaTooMany: 'تلاش‌های ناموفق زیاد بود؛ کمی بعد دوباره تلاش کنید.',
    twofaUseBackup: 'استفاده از کد پشتیبان',
    twofaUseTotp: 'استفاده از کد اپ',
    twofaBack: 'بازگشت',
    demoTitle: 'حساب نمایشی',
    demoHint: 'برای ورود نمایشی از این مشخصات استفاده کنید:',
    fillDemo: 'پر کردن مشخصات نمایشی',
    hero: [
      'مصرف ترافیک را زنده ببینید',
      'هشدارهای سهمیه، پیش از قطعی',
      'سیاست‌ها و دستورها، با اجرای خشک',
      'گزارش‌های مصرف، آماده خروجی',
    ],
  },
  en: {
    appName: 'AutoDS',
    subtitle: 'Dedicated-server traffic management',
    title: 'Sign in to the console',
    email: 'Email',
    password: 'Password',
    signIn: 'Sign in',
    invalidCredentials: 'Invalid username or password',
    banned: 'Too many failed attempts; try again shortly.',
    forgotPassword: 'Forgot password',
    forgotPasswordHint: 'Enter the account email; if an account exists for it, a reset link will be sent.',
    forgotPasswordSent: 'If an account exists for this email, a reset link has been sent.',
    sendResetLink: 'Send reset link',
    resetDemoLink: 'Demo reset link (no real email is sent):',
    twofaLoginTitle: 'Enter your verification code',
    twofaLoginHint: 'Enter the 6-digit code from your authenticator app.',
    twofaBackupLoginHint: 'Enter one of your backup codes.',
    twofaCode: 'Verification code',
    twofaInvalidCode: 'Invalid code',
    twofaTooMany: 'Too many failed attempts; try again shortly.',
    twofaUseBackup: 'Use a backup code',
    twofaUseTotp: 'Use the app code',
    twofaBack: 'Back',
    demoTitle: 'Demo account',
    demoHint: 'Use these credentials to enter the demo:',
    fillDemo: 'Fill demo credentials',
    hero: [
      'See traffic usage live',
      'Quota alerts before the cutoff',
      'Policies and commands, with dry run',
      'Usage reports, ready to export',
    ],
  },
} as const

type LoginResponse = {
  token?: string
  username?: string
  role?: string
  status?: string
  pending_token?: string
}

/** One icon per hero slide, paired with its text (2026-11-30: the
 * slides were text-only, so no icon could be wrong — each slide now
 * carries the icon its text means): live traffic → Activity, quota
 * alerts → Bell, policies/commands → Terminal, reports → FileText. */
const HERO_ICONS = [
  <Activity key="traffic" size={30} aria-hidden="true" />,
  <Bell key="alerts" size={30} aria-hidden="true" />,
  <Terminal key="policies" size={30} aria-hidden="true" />,
  <FileText key="reports" size={30} aria-hidden="true" />,
]

export function LoginPage() {
  const { lang, signIn, navigate } = useApp()
  // The login page has its own fa/en copy; a custom language falls back
  // to fa here (its strings live in the managed-language registry).
  const labels = LABELS[lang === 'en' ? 'en' : 'fa']
  const demoMode = isDemoMode()
  // LMP's demo login pre-fills the demo credentials; the demo box below
  // shows them too, so the demo is enterable without guessing.
  const [email, setEmail] = useState(demoMode ? DEMO_EMAIL : '')
  const [password, setPassword] = useState(demoMode ? DEMO_PASSWORD : '')
  const [loginError, setLoginError] = useState<'invalid' | 'banned' | null>(null)
  // Forgot password: a modal popup over the login page (shared Modal,
  // portaled, ×/Esc/backdrop close) — NOT an inline form that makes
  // the login page taller, and NOT a separate page. The request never
  // reveals whether the email exists. In demo mode the mock returns
  // the demo reset token, shown here so the flow is testable without
  // real email (AutoDS has no SMTP channel).
  const [forgotOpen, setForgotOpen] = useState(false)
  const [forgotEmail, setForgotEmail] = useState('')
  const [forgotSent, setForgotSent] = useState(false)
  const [forgotToken, setForgotToken] = useState('')

  function closeForgot() {
    setForgotOpen(false)
    setForgotSent(false)
    setForgotToken('')
  }
  // Second login step (TOTP authenticator only): the backend returns
  // pending_2fa + a short-lived pending token instead of a session
  // token; the demo mock does the same once 2FA is enabled in Profile.
  const [step, setStep] = useState<'password' | 'code'>('password')
  const [pendingToken, setPendingToken] = useState('')
  const [useRecovery, setUseRecovery] = useState(false)
  const [code, setCode] = useState('')
  const [recoveryCode, setRecoveryCode] = useState('')
  const [codeError, setCodeError] = useState<'invalid' | 'locked' | null>(null)
  const [slide, setSlide] = useState(0)
  const [heroPaused, setHeroPaused] = useState(false)

  useEffect(() => {
    if (heroPaused) return undefined
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return undefined
    const id = setInterval(() => setSlide((s) => (s + 1) % labels.hero.length), 5000)
    return () => clearInterval(id)
  }, [heroPaused, labels.hero.length])

  async function submit(event: FormEvent) {
    event.preventDefault()
    // Demo mode has no real auth backend (the mock /auth/login accepts
    // anything), so the demo credential rule lives here: only the
    // published demo credentials open the dashboard; anything else
    // shows a clear error. Real builds go through the API instead.
    if (demoMode) {
      const ok = email.trim().toLowerCase() === DEMO_EMAIL && password === demoPassword()
      if (!ok) {
        setLoginError('invalid')
        return
      }
      setLoginError(null)
      if (mockTwoFaEnabled()) {
        // 2FA was enabled in the demo Profile: ask for a code, like the
        // real flow. 2FA is off by default, so the demo login stays
        // code-free unless the user turns it on.
        setPendingToken('mock-pending-token')
        setStep('code')
        return
      }
      setLoginError(null)
      signIn(DEMO_TOKEN, {
        username: DEMO_USER.username,
        role: DEMO_USER.role,
        email: DEMO_USER.email,
      })
      navigate('dashboard')
      return
    }
    try {
      const result = await apiPost<LoginResponse>('/auth/login', { identifier: email, password })
      if (result.data.status === 'pending_2fa') {
        // Password ok, 2FA on: no session token yet — second step.
        setPendingToken(result.data.pending_token || '')
        setStep('code')
        return
      }
      const token = result.data.token
      if (!token) throw new Error('no token in login response')
      setLoginError(null)
      signIn(token, { username: result.data.username || email, role: result.data.role })
      navigate('dashboard')
    } catch (err) {
      setLoginError(err instanceof Error && err.message.includes('429') ? 'banned' : 'invalid')
    }
  }

  async function submitForgot(event: FormEvent) {
    event.preventDefault()
    setForgotSent(false)
    setForgotToken('')
    try {
      const result = await apiPost<{ detail?: string; demo_token?: string }>(
        '/auth/password/forgot', { email: forgotEmail.trim() })
      setForgotToken(result.data.demo_token || '')
    } catch {
      // The request never reveals whether the email exists — even a
      // failure shows the same "sent" message.
    }
    setForgotSent(true)
  }

  async function submitCode(event: FormEvent) {
    event.preventDefault()
    setCodeError(null)
    const body = useRecovery
      ? { pending_token: pendingToken, recovery_code: recoveryCode.trim() }
      : { pending_token: pendingToken, code: code.trim() }
    try {
      const result = await apiPost<LoginResponse>('/auth/2fa/login-verify', body)
      const token = result.data.token
      if (!token) throw new Error('no token in 2fa response')
      signIn(token, { username: email, role: demoMode ? DEMO_USER.role : undefined, email })
      navigate('dashboard')
    } catch (err) {
      const message = err instanceof Error ? err.message : ''
      setCodeError(message.includes('423') || message.includes('429') ? 'locked' : 'invalid')
    }
  }

  return (
    <div data-testid="login-page" className="login-container">
      <div className="login-orbs" aria-hidden="true">
        <span className="login-orb login-orb-1" />
        <span className="login-orb login-orb-2" />
        <span className="login-orb login-orb-3" />
      </div>
      <div className="login-top-controls">
        <ThemeToggle />
        <LanguageToggle />
      </div>
      <div className="login-layout">
        <div
          className="login-hero"
          onMouseEnter={() => setHeroPaused(true)}
          onMouseLeave={() => setHeroPaused(false)}
          onFocus={() => setHeroPaused(true)}
          onBlur={() => setHeroPaused(false)}
        >
          <img className="login-hero-logo" src={`${import.meta.env.BASE_URL}logo.svg`} alt="AutoDS" />
          <div className="login-hero-slides" aria-live="polite">
            {labels.hero.map((line, i) => (
              <p key={line} className={i === slide ? 'login-hero-slide active' : 'login-hero-slide'}>
                <span className="login-hero-slide-icon" aria-hidden="true">{HERO_ICONS[i]}</span>
                {line}
              </p>
            ))}
          </div>
          <div className="login-hero-dots">
            {labels.hero.map((line, i) => (
              <button
                key={line}
                type="button"
                className={i === slide ? 'login-hero-dot active' : 'login-hero-dot'}
                aria-label={`${i + 1} / ${labels.hero.length}`}
                onClick={() => setSlide(i)}
              />
            ))}
          </div>
        </div>
        <form className="login-form login-anim" onSubmit={step === 'code' ? submitCode : submit} data-testid="login-form">
          <img className="login-logo" src={`${import.meta.env.BASE_URL}logo.svg`} alt="AutoDS" />
          <h1>{labels.appName}</h1>
          <p className="login-subtitle">{labels.subtitle}</p>
          <h2 className="login-title">{labels.title}</h2>
          {demoMode && (
            <div data-testid="demo-credentials" className="demo-notice">
              <strong>{labels.demoTitle}</strong>
              <span>{labels.demoHint}</span>
              <code>{DEMO_EMAIL} / {demoPassword()}</code>
              <button
                type="button"
                data-testid="demo-fill"
                className="login-link"
                onClick={() => {
                  setEmail(DEMO_EMAIL)
                  setPassword(demoPassword())
                  setLoginError(null)
                }}
              >
                {labels.fillDemo}
              </button>
            </div>
          )}
          {loginError && (
            <div data-testid="login-error" role="alert" className="error-message">
              {loginError === 'banned' ? labels.banned : labels.invalidCredentials}
            </div>
          )}
          {step === 'code' ? (
            <div data-testid="login-2fa-step">
              <h2 className="login-title">{labels.twofaLoginTitle}</h2>
              <p className="login-subtitle">{useRecovery ? labels.twofaBackupLoginHint : labels.twofaLoginHint}</p>
              {codeError && (
                <div data-testid="login-2fa-error" role="alert" className="error-message">
                  {codeError === 'locked' ? labels.twofaTooMany : labels.twofaInvalidCode}
                </div>
              )}
              <div>
                <div className="form-group">
                  <label htmlFor="login-2fa-code">{labels.twofaCode}</label>
                  <input
                    id="login-2fa-code"
                    data-testid="login-2fa-code"
                    type="text"
                    inputMode={useRecovery ? 'text' : 'numeric'}
                    autoComplete="one-time-code"
                    maxLength={useRecovery ? 10 : 6}
                    value={useRecovery ? recoveryCode : code}
                    onChange={(event) => {
                      if (useRecovery) setRecoveryCode(event.target.value.trim())
                      else setCode(event.target.value.replace(/\D/g, '').slice(0, 6))
                    }}
                    required
                  />
                </div>
                <button data-testid="login-2fa-submit" type="submit" className="btn-primary">
                  {labels.signIn}
                </button>
              </div>
              <button
                type="button"
                data-testid="login-2fa-toggle"
                className="login-link"
                onClick={() => {
                  setUseRecovery((v) => !v)
                  setCodeError(null)
                }}
              >
                {useRecovery ? labels.twofaUseTotp : labels.twofaUseBackup}
              </button>
              <button
                type="button"
                data-testid="login-2fa-back"
                className="login-link"
                onClick={() => {
                  setStep('password')
                  setCode('')
                  setRecoveryCode('')
                  setCodeError(null)
                }}
              >
                {labels.twofaBack}
              </button>
            </div>
          ) : (
            <>
              <div className="form-group">
                <label htmlFor="login-username">{labels.email}</label>
                <input
                  id="login-username"
                  data-testid="login-username"
                  type="text"
                  inputMode="email"
                  value={email}
                  required
                  autoComplete="username"
                  placeholder={labels.email}
                  onChange={(event) => setEmail(event.target.value)}
                />
              </div>
              <div className="form-group">
                <label htmlFor="login-password">{labels.password}</label>
                <input
                  id="login-password"
                  data-testid="login-password"
                  type="password"
                  value={password}
                  required
                  minLength={6}
                  autoComplete="current-password"
                  onChange={(event) => setPassword(event.target.value)}
                />
              </div>
              <button data-testid="login-submit" type="submit" className="btn-primary">
                {labels.signIn}
              </button>
              <button
                type="button"
                data-testid="login-forgot-link"
                className="login-link"
                onClick={() => { setForgotOpen(true); setLoginError(null) }}
              >
                {labels.forgotPassword}
              </button>
            </>
          )}
        </form>
      </div>
      {forgotOpen && (
        <Modal title={labels.forgotPassword} onClose={closeForgot} size="sm" testId="forgot-modal">
          <div data-testid="login-forgot-form">
            <p className="login-subtitle">{labels.forgotPasswordHint}</p>
            {forgotSent ? (
              <>
                <p data-testid="forgot-sent" className="success-message">{labels.forgotPasswordSent}</p>
                {forgotToken && (
                  <p data-testid="forgot-demo-link" className="demo-notice">
                    {labels.resetDemoLink}{' '}
                    <button
                      type="button"
                      className="login-link"
                      onClick={() => {
                        window.location.hash = `#/reset-password?token=${forgotToken}`
                        window.dispatchEvent(new HashChangeEvent('hashchange'))
                      }}
                    >
                      {forgotToken}
                    </button>
                  </p>
                )}
              </>
            ) : (
              <form onSubmit={submitForgot}>
                <div className="form-group">
                  <label htmlFor="forgot-email">{labels.email}</label>
                  <input
                    id="forgot-email"
                    data-testid="forgot-email"
                    type="email"
                    value={forgotEmail}
                    required
                    autoComplete="email"
                    placeholder={labels.email}
                    onChange={(event) => setForgotEmail(event.target.value)}
                  />
                </div>
                <button data-testid="forgot-submit" type="submit" className="btn-primary">
                  {labels.sendResetLink}
                </button>
              </form>
            )}
            <button
              type="button"
              data-testid="forgot-back"
              className="login-link"
              onClick={closeForgot}
            >
              {labels.twofaBack}
            </button>
          </div>
        </Modal>
      )}
    </div>
  )
}

export default LoginPage
