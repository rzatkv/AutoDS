import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { apiPost } from '../api'
import { DEMO_TOKEN, DEMO_USER, isDemoMode } from '../config'
import { useApp } from '../context'
import { LanguageToggle, ThemeToggle } from './Layout'

/**
 * Demo-login page in LMP's Login.js style: gradient orbs, glass card,
 * gradient hero with rotating feature slides, branding, inputs and a
 * gradient submit button — plus the demo credentials shown on the
 * page, like LMP's demo login (demo@demo.com / demo1234).
 *
 * Bilingual labels are literals in this file by design — src/i18n.ts
 * belongs to another track (same pattern as '../pwa/InstallButton').
 * There is no "Enter the demo" button anywhere on this page.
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
    register: 'ثبت‌نام',
    invalidCredentials: 'نام کاربری یا رمز عبور نادرست است',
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
    register: 'Register',
    invalidCredentials: 'Invalid username or password',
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

type LoginResponse = { token?: string; username?: string; role?: string; status?: string }

export function LoginPage() {
  const { lang, signIn, navigate } = useApp()
  const labels = LABELS[lang]
  const demoMode = isDemoMode()
  // LMP's demo login pre-fills the demo credentials; the demo box below
  // shows them too, so the demo is enterable without guessing.
  const [email, setEmail] = useState(demoMode ? DEMO_EMAIL : '')
  const [password, setPassword] = useState(demoMode ? DEMO_PASSWORD : '')
  const [error, setError] = useState(false)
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
      const ok = email.trim().toLowerCase() === DEMO_EMAIL && password === DEMO_PASSWORD
      if (!ok) {
        setError(true)
        return
      }
      setError(false)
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
      const token = result.data.token
      if (!token) throw new Error('no token in login response')
      setError(false)
      signIn(token, { username: result.data.username || email, role: result.data.role })
      navigate('dashboard')
    } catch {
      setError(true)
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
          <span className="login-hero-logo" aria-hidden="true">A</span>
          <div className="login-hero-slides" aria-live="polite">
            {labels.hero.map((line, i) => (
              <p key={line} className={i === slide ? 'login-hero-slide active' : 'login-hero-slide'}>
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
        <form className="login-form login-anim" onSubmit={submit} data-testid="login-form">
          <span className="login-logo" aria-hidden="true">A</span>
          <h1>{labels.appName}</h1>
          <p className="login-subtitle">{labels.subtitle}</p>
          <h2 className="login-title">{labels.title}</h2>
          {demoMode && (
            <div data-testid="demo-credentials" className="demo-notice">
              <strong>{labels.demoTitle}</strong>
              <span>{labels.demoHint}</span>
              <code>{DEMO_EMAIL} / {DEMO_PASSWORD}</code>
              <button
                type="button"
                data-testid="demo-fill"
                className="login-link"
                onClick={() => {
                  setEmail(DEMO_EMAIL)
                  setPassword(DEMO_PASSWORD)
                  setError(false)
                }}
              >
                {labels.fillDemo}
              </button>
            </div>
          )}
          {error && (
            <div data-testid="login-error" role="alert" className="error-message">
              {labels.invalidCredentials}
            </div>
          )}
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
            data-testid="go-register"
            type="button"
            onClick={() => navigate('register')}
            className="login-link"
          >
            {labels.register}
          </button>
        </form>
      </div>
    </div>
  )
}

export default LoginPage
