import { useEffect, useRef, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import type { FormEvent } from 'react'
import { Activity, Bell, FileText, Terminal } from 'lucide-react'
import { apiGet, apiPost } from '../api'
import { DEMO_TOKEN, DEMO_USER, isDemoMode } from '../config'
import { demoPassword, mockTwoFaEnabled } from '../mockData'
import { useApp } from '../context'
import { LanguageToggle, ThemeToggle, usePanelName } from './Layout'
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
    appName: 'سامانه پایش ترافیک AutoDS',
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
    socialTitle: 'یا با حساب اجتماعی وارد شوید',
    socialTelegram: 'ورود با تلگرام',
    socialGoogle: 'ورود با گوگل',
    socialGitHub: 'ورود با گیت‌هاب',
    socialNotConfigured: 'ورود اجتماعی پیکربندی نشده است؛ از رایانامه و رمز عبور استفاده کنید.',
    socialFailed: 'ورود اجتماعی ناموفق بود؛ دوباره تلاش کنید.',
    socialTelegramHint: 'برای ادامه، روی دکمه تلگرام که نمایش داده می‌شود کلیک کنید.',
    socialGoogleHint: 'برای ادامه، روی دکمه گوگل که نمایش داده می‌شود کلیک کنید.',
    captchaTitle: 'تأیید امنیتی',
    captchaAnswer: 'پاسخ',
    captchaRefresh: 'چالش تازه',
    captchaFailed: 'پاسخ نادرست یا منقضی است؛ چالش تازه را حل کنید.',
    captchaRecaptchaNote: 'تأیید reCAPTCHA هنگام ورود انجام می‌شود.',
    captchaRecaptchaFailed: 'بارگذاری reCAPTCHA ناموفق بود؛ ورود بدون آن ممکن نیست.',
    hero: [
      'مصرف ترافیک را زنده ببینید',
      'هشدارهای سهمیه، پیش از قطعی',
      'سیاست‌ها و دستورها، با اجرای خشک',
      'گزارش‌های مصرف، آماده خروجی',
    ],
  },
  en: {
    appName: 'AutoDS Traffic Monitoring System',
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
    socialTitle: 'Or sign in with a social account',
    socialTelegram: 'Sign in with Telegram',
    socialGoogle: 'Sign in with Google',
    socialGitHub: 'Sign in with GitHub',
    socialNotConfigured: 'Social sign-in is not configured; use email and password.',
    socialFailed: 'Social sign-in failed; try again.',
    socialTelegramHint: 'Click the Telegram button that appears to continue.',
    socialGoogleHint: 'Click the Google button that appears to continue.',
    captchaTitle: 'Security check',
    captchaAnswer: 'Answer',
    captchaRefresh: 'New challenge',
    captchaFailed: 'Wrong or expired answer; solve the new challenge.',
    captchaRecaptchaNote: 'The reCAPTCHA check runs when you sign in.',
    captchaRecaptchaFailed: 'reCAPTCHA failed to load; sign-in is not possible without it.',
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
  email?: string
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

type SocialConfig = {
  telegram_enabled: boolean
  telegram_bot_username: string
  telegram_configured: boolean
  google_enabled: boolean
  google_client_id: string
  google_configured: boolean
  github_enabled: boolean
  github_client_id: string
  github_configured: boolean
}

type CaptchaConfig = {
  enabled: boolean
  provider: string
  site_key: string
  secret_configured: boolean
  custom_models: string[]
}

type CaptchaChallenge = { challenge_id: string; question: string; model: string }

/** Window globals for the provider scripts (Telegram widget, Google
 * Identity Services, reCAPTCHA) — loaded on demand, only when the
 * matching provider is configured, so the login page stays offline
 * in demo mode and when nothing is configured. */
type WindowSocial = {
  __autodsTelegramAuth?: (user: unknown) => void
  grecaptcha?: {
    render: (el: HTMLElement, opts: Record<string, unknown>) => number
    execute: (key: string, opts: { action: string }) => Promise<string>
    reset?: (id: number) => void
  }
  google?: {
    accounts: {
      id: {
        initialize: (opts: Record<string, unknown>) => void
        renderButton: (el: HTMLElement, opts: Record<string, unknown>) => void
      }
    }
  }
}

function socialWindow(): WindowSocial {
  return window as unknown as WindowSocial
}

/** The redirect URI registered in the GitHub OAuth app (LMP's
 * getSocialRedirectUri, utils/socialAuth.js): the app root, derived
 * from the current origin, so it is right on any domain — the demo
 * registers https://rzatkv.github.io/AutoDS/ and the panel its own
 * origin. GitHub redirects back here with ?code= & ?state=. */
function getSocialRedirectUri(): string {
  return `${window.location.origin}${import.meta.env.BASE_URL}`
}

function makeOAuthNonce(): string {
  try {
    const bytes = new Uint8Array(16)
    window.crypto.getRandomValues(bytes)
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
  } catch {
    return `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`
  }
}

/** Read ?code= / ?state= / ?error= from the query string or from the
 * hash query (LMP SocialCallback.js: the demo uses a HashRouter, so
 * the provider's query may live after the "#"). */
function parseOAuthCallback(): { code: string | null; state: string | null; error: string | null } {
  const fromSearch = new URLSearchParams(window.location.search)
  if (fromSearch.get('code') || fromSearch.get('state') || fromSearch.get('error')) {
    return {
      code: fromSearch.get('code'),
      state: fromSearch.get('state'),
      error: fromSearch.get('error'),
    }
  }
  if (window.location.hash.includes('?')) {
    const fromHash = new URLSearchParams(window.location.hash.split('?')[1])
    return {
      code: fromHash.get('code'),
      state: fromHash.get('state'),
      error: fromHash.get('error'),
    }
  }
  return { code: null, state: null, error: null }
}

/** Brand marks for the social login buttons (round 3, item 11; user,
 * 2026-12-01): same style as LicenseManagerPro's Telegram/Google/
 * GitHub buttons (LMP frontend/src/components/SocialBrandIcons.js,
 * v3.0.15) — small inline SVGs, no new dependency; lucide-react has no
 * brand icons. Google's G keeps its four brand colours; Telegram's
 * plane uses currentColor so the button's brand colour drives it;
 * GitHub's octocat mark is LMP's (fill currentColor on the dark
 * #181717 button). */
function TelegramIcon({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M2.01 21 23 12 2.01 3 2 10l15 2-15 2z" />
    </svg>
  )
}

function GitHubIcon({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12" />
    </svg>
  )
}

function GoogleIcon({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <path fill="#4285F4" d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z" />
      <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z" />
      <path fill="#FBBC05" d="M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.98-3.09z" />
      <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09C6.22 6.86 8.87 4.75 12 4.75z" />
    </svg>
  )
}

/** One social login button in LMP's style (SocialButtons.css +
 * Login.css .social-btn, v3.0.15/v3.0.18): full-width, 48px tall,
 * brand colour + mark, hover lift, visible focus ring. The brand
 * styling is inline here because login.css belongs to another track —
 * the handlers and testids are unchanged, style only. */
const SOCIAL_BTN_BASE: CSSProperties = {
  width: '100%',
  minHeight: 48,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 10,
  borderRadius: 14,
  fontSize: 14,
  fontWeight: 700,
  fontFamily: 'inherit',
  cursor: 'pointer',
  transition: 'transform 0.2s ease, box-shadow 0.2s ease, filter 0.2s ease, background-color 0.2s ease',
}

const SOCIAL_BRANDS = {
  telegram: {
    base: {
      background: '#229ED9',
      border: '1px solid #229ED9',
      color: '#fff',
      boxShadow: '0 6px 18px rgba(34, 158, 217, 0.35)',
    },
    hover: {
      background: '#1d8cc4',
      borderColor: '#1d8cc4',
      boxShadow: '0 10px 24px rgba(34, 158, 217, 0.45)',
    },
  },
  google: {
    base: {
      background: '#fff',
      border: '1px solid #dadce0',
      color: '#1f1f1f',
      boxShadow: '0 6px 18px rgba(60, 64, 67, 0.16)',
    },
    hover: {
      background: '#f8f9fa',
      boxShadow: '0 10px 24px rgba(60, 64, 67, 0.24)',
    },
  },
  // LMP SocialButtons.css .social-btn-github: near-black button, white
  // mark — the same dark button in both themes.
  github: {
    base: {
      background: '#181717',
      border: '1px solid rgba(255, 255, 255, 0.18)',
      color: '#fff',
      boxShadow: '0 6px 18px rgba(0, 0, 0, 0.35)',
    },
    hover: {
      background: '#000',
      borderColor: 'rgba(255, 255, 255, 0.18)',
      boxShadow: '0 10px 24px rgba(0, 0, 0, 0.45)',
    },
  },
} as const

function SocialButton({
  provider,
  testId,
  disabled,
  onClick,
  children,
}: {
  provider: 'telegram' | 'google' | 'github'
  testId: string
  disabled: boolean
  onClick: () => void
  children: ReactNode
}) {
  const [hover, setHover] = useState(false)
  const brand = SOCIAL_BRANDS[provider]
  return (
    <button
      type="button"
      data-testid={testId}
      className="social-btn"
      disabled={disabled}
      onClick={onClick}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      onFocus={() => setHover(true)}
      onBlur={() => setHover(false)}
      style={{
        ...SOCIAL_BTN_BASE,
        ...brand.base,
        ...(hover && !disabled ? { ...brand.hover, transform: 'translateY(-2px)' } : {}),
        ...(disabled ? { opacity: 0.6, cursor: 'not-allowed' } : {}),
      }}
    >
      {children}
    </button>
  )
}

export function LoginPage() {
  const { lang, signIn, navigate } = useApp()
  // The login page has its own fa/en copy; a custom language falls back
  // to fa here (its strings live in the managed-language registry).
  const labels = LABELS[lang === 'en' ? 'en' : 'fa']
  // Panel display name (round 3, item J): the admin-set name, fa only
  // for the Persian UI and en for every other locale; falls back to the
  // built-in display name above while the setting loads.
  const panelName = usePanelName()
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
  // GAP 1 — social login (public config; fails quietly to "not
  // configured" when the backend has no credentials). In demo mode
  // the mock config is used and the buttons sign in as the demo user.
  const [socialConfig, setSocialConfig] = useState<SocialConfig | null>(null)
  const [socialError, setSocialError] = useState(false)
  const [socialBusy, setSocialBusy] = useState<'telegram' | 'google' | 'github' | null>(null)
  const [telegramWidgetShown, setTelegramWidgetShown] = useState(false)
  const [googleWidgetShown, setGoogleWidgetShown] = useState(false)
  const telegramContainerRef = useRef<HTMLDivElement | null>(null)
  const googleContainerRef = useRef<HTMLDivElement | null>(null)
  // GAP 2 — captcha (public config; the server is the authority and
  // refuses the login when the challenge is missing/wrong, even if
  // this page is bypassed). Default ON with the custom captcha: no
  // config means no challenge.
  const [captchaConfig, setCaptchaConfig] = useState<CaptchaConfig | null>(null)
  const [captchaChallenge, setCaptchaChallenge] = useState<CaptchaChallenge | null>(null)
  const [captchaAnswer, setCaptchaAnswer] = useState('')
  const [captchaToken, setCaptchaToken] = useState('')
  const [captchaError, setCaptchaError] = useState(false)
  const [recaptchaState, setRecaptchaState] = useState<'idle' | 'loading' | 'ready' | 'failed'>('idle')
  const recaptchaBoxRef = useRef<HTMLDivElement | null>(null)
  const recaptchaWidgetId = useRef<number | null>(null)

  const telegramAvailable = demoMode || (socialConfig?.telegram_configured ?? false)
  const googleAvailable = demoMode || (socialConfig?.google_configured ?? false)
  const githubAvailable = demoMode || (socialConfig?.github_configured ?? false)
  const captchaEnabled = captchaConfig?.enabled ?? false
  const captchaIsCustom = captchaEnabled && captchaConfig?.provider === 'custom'
  const captchaIsRecaptcha = captchaEnabled
    && (captchaConfig?.provider === 'recaptcha_v2' || captchaConfig?.provider === 'recaptcha_v3')

  useEffect(() => {
    let cancelled = false
    apiGet<SocialConfig>('/auth/social-config')
      .then((r) => { if (!cancelled) setSocialConfig(r.data) })
      .catch(() => { if (!cancelled) setSocialConfig(null) })
    apiGet<CaptchaConfig>('/auth/captcha/config')
      .then((r) => { if (!cancelled) setCaptchaConfig(r.data) })
      .catch(() => { if (!cancelled) setCaptchaConfig(null) })
    return () => { cancelled = true }
  }, [])

  // GitHub OAuth callback (live-check defect, 2026-12-01 — round 3
  // item 11): GitHub redirects back to the app root with ?code= &
  // ?state=github:login:<nonce>. The nonce is verified against the
  // state stored in sessionStorage before the redirect; a mismatch
  // means the round-trip is not ours and the login is refused. The
  // code is single-use, so the query is scrubbed from the URL right
  // after the exchange so a refresh cannot replay it.
  useEffect(() => {
    const { code, state, error } = parseOAuthCallback()
    if (error || !code || !state) return
    const [provider, intent, nonce] = state.split(':')
    if (provider !== 'github' || intent !== 'login' || !nonce) return
    let stored: string | null = null
    try {
      stored = window.sessionStorage.getItem('autods-oauth-state')
      window.sessionStorage.removeItem('autods-oauth-state')
    } catch { /* private mode */ }
    if (!stored || stored !== state) { setSocialError(true); return }
    const cleanUrl = () => {
      try {
        window.history.replaceState(null, '', window.location.pathname + window.location.hash)
      } catch { /* ignore */ }
    }
    if (demoMode) {
      // Demo: no backend to exchange the code with — a valid
      // round-trip signs in as the demo user, like the mock button.
      cleanUrl()
      signIn(DEMO_TOKEN, {
        username: DEMO_USER.username,
        role: DEMO_USER.role,
        email: DEMO_USER.email,
      })
      navigate('dashboard')
      return
    }
    setSocialBusy('github')
    apiPost<LoginResponse>('/auth/social/github', { code, redirect_uri: getSocialRedirectUri() })
      .then((r) => { cleanUrl(); handleSocialResponse(r.data) })
      .catch(() => { cleanUrl(); setSocialError(true) })
      .finally(() => setSocialBusy(null))
    // Runs once on mount; handleSocialResponse/signIn/navigate are
    // stable for this page's lifetime.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function fetchChallenge() {
    try {
      const r = await apiPost<CaptchaChallenge>('/auth/captcha/challenge', {})
      setCaptchaChallenge(r.data)
      setCaptchaAnswer('')
    } catch {
      setCaptchaChallenge(null)
    }
  }

  useEffect(() => {
    if (captchaIsCustom) void fetchChallenge()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [captchaIsCustom])

  // reCAPTCHA v2/v3: load Google's script only when configured.
  useEffect(() => {
    if (!captchaIsRecaptcha || !captchaConfig?.site_key) return undefined
    const w = socialWindow()
    if (w.grecaptcha) { setRecaptchaState('ready'); return undefined }
    setRecaptchaState('loading')
    const script = document.createElement('script')
    script.src = captchaConfig.provider === 'recaptcha_v3'
      ? `https://www.google.com/recaptcha/api.js?render=${encodeURIComponent(captchaConfig.site_key)}`
      : 'https://www.google.com/recaptcha/api.js'
    script.async = true
    script.defer = true
    script.onload = () => setRecaptchaState('ready')
    script.onerror = () => setRecaptchaState('failed')
    document.head.appendChild(script)
    return () => { script.onload = null; script.onerror = null }
  }, [captchaIsRecaptcha, captchaConfig?.site_key, captchaConfig?.provider])

  // reCAPTCHA v2: render the checkbox widget once the script is ready.
  useEffect(() => {
    if (recaptchaState !== 'ready' || captchaConfig?.provider !== 'recaptcha_v2') return
    const w = socialWindow()
    if (!w.grecaptcha || !recaptchaBoxRef.current || recaptchaWidgetId.current !== null) return
    recaptchaWidgetId.current = w.grecaptcha.render(recaptchaBoxRef.current, {
      sitekey: captchaConfig.site_key,
      callback: (token: unknown) => setCaptchaToken(String(token ?? '')),
      'expired-callback': () => setCaptchaToken(''),
    })
  }, [recaptchaState, captchaConfig?.provider, captchaConfig?.site_key])

  function handleSocialResponse(data: LoginResponse) {
    if (data.status === 'pending_2fa') {
      setPendingToken(data.pending_token || '')
      setStep('code')
      return
    }
    const token = data.token
    if (!token) throw new Error('no token in social response')
    setLoginError(null)
    signIn(token, {
      username: data.username || DEMO_USER.username,
      role: data.role || DEMO_USER.role,
      email: data.email || DEMO_USER.email,
    })
    navigate('dashboard')
  }

  function loadScriptOnce(src: string, marker: string): Promise<void> {
    return new Promise((resolve, reject) => {
      if (document.querySelector(`script[${marker}]`)) { resolve(); return }
      const script = document.createElement('script')
      script.src = src
      script.async = true
      script.setAttribute(marker, '')
      script.onload = () => resolve()
      script.onerror = () => reject(new Error('script load failed'))
      document.head.appendChild(script)
    })
  }

  async function socialLogin(provider: 'telegram' | 'google' | 'github') {
    setSocialError(false)
    if (demoMode) {
      // Mock social login (demo): same demo session as the password
      // flow — no provider is contacted in the demo.
      signIn(DEMO_TOKEN, {
        username: DEMO_USER.username,
        role: DEMO_USER.role,
        email: DEMO_USER.email,
      })
      navigate('dashboard')
      return
    }
    setSocialBusy(provider)
    try {
      if (provider === 'github') {
        // GitHub has no JS widget: OAuth redirect flow (LMP v3.0.14
        // pattern). The state nonce is kept in sessionStorage and
        // verified when GitHub redirects back to the app root — the
        // login page exchanges the code below (see the callback
        // effect). The redirect URI is the app root, so the admin
        // registers exactly this URL in the GitHub OAuth app.
        const clientId = socialConfig?.github_client_id
        if (!clientId) throw new Error('github not configured')
        const nonce = makeOAuthNonce()
        const state = `github:login:${nonce}`
        try { window.sessionStorage.setItem('autods-oauth-state', state) } catch { /* private mode */ }
        const redirectUri = getSocialRedirectUri()
        const url = `https://github.com/login/oauth/authorize?client_id=${encodeURIComponent(clientId)}&redirect_uri=${encodeURIComponent(redirectUri)}&scope=${encodeURIComponent('read:user user:email')}&state=${encodeURIComponent(state)}`
        window.location.assign(url)
        return
      }
      if (provider === 'telegram') {
        const username = socialConfig?.telegram_bot_username
        if (!username) throw new Error('telegram not configured')
        socialWindow().__autodsTelegramAuth = (user: unknown) => {
          apiPost<LoginResponse>('/auth/social/telegram', user)
            .then((r) => handleSocialResponse(r.data))
            .catch(() => setSocialError(true))
        }
        setTelegramWidgetShown(true)
        // The official widget renders its own button inside the
        // container; the script tag carries the bot + callback.
        await new Promise<void>((resolve) => {
          // Wait a tick so the container div is mounted first.
          requestAnimationFrame(() => resolve())
        })
        if (!document.querySelector('script[data-autods-telegram-widget]')) {
          const script = document.createElement('script')
          script.src = 'https://telegram.org/js/telegram-widget.js?22'
          script.async = true
          script.setAttribute('data-autods-telegram-widget', '')
          script.setAttribute('data-telegram-login', username)
          script.setAttribute('data-size', 'large')
          script.setAttribute('data-onauth', '__autodsTelegramAuth(user)')
          script.setAttribute('data-request-access', 'write')
          telegramContainerRef.current?.appendChild(script)
        }
      } else {
        const clientId = socialConfig?.google_client_id
        if (!clientId) throw new Error('google not configured')
        setGoogleWidgetShown(true)
        await new Promise<void>((resolve) => {
          requestAnimationFrame(() => resolve())
        })
        await loadScriptOnce('https://accounts.google.com/gsi/client', 'data-autods-google-gsi')
        const w = socialWindow()
        if (!w.google) throw new Error('google script failed')
        w.google.accounts.id.initialize({
          client_id: clientId,
          callback: (response: unknown) => {
            const credential = (response as { credential?: string } | null)?.credential
            if (!credential) { setSocialError(true); return }
            apiPost<LoginResponse>('/auth/social/google', { id_token: credential })
              .then((r) => handleSocialResponse(r.data))
              .catch(() => setSocialError(true))
          },
        })
        if (googleContainerRef.current) {
          w.google.accounts.id.renderButton(googleContainerRef.current, { theme: 'outline', size: 'large' })
        }
      }
    } catch {
      setSocialError(true)
    } finally {
      setSocialBusy(null)
    }
  }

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
      if (captchaEnabled) {
        // Demo captcha is enforced through the mock login, which
        // checks the single-use challenge exactly like the backend;
        // a failure refreshes the challenge instead of signing in.
        try {
          await apiPost<LoginResponse>('/auth/login', {
            identifier: email, password,
            captcha_challenge_id: captchaChallenge?.challenge_id,
            captcha_answer: captchaAnswer,
            captcha_token: captchaToken,
          })
        } catch {
          setCaptchaError(true)
          if (captchaIsCustom) void fetchChallenge()
          return
        }
        setCaptchaError(false)
      }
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
      let tokenForLogin = captchaToken
      if (captchaIsRecaptcha && captchaConfig?.provider === 'recaptcha_v3') {
        // v3 is invisible: mint the token at submit time.
        if (recaptchaState === 'failed') {
          setCaptchaError(true)
          return
        }
        const w = socialWindow()
        if (w.grecaptcha && captchaConfig.site_key) {
          tokenForLogin = await w.grecaptcha.execute(captchaConfig.site_key, { action: 'login' })
        }
      }
      if (captchaIsRecaptcha && captchaConfig?.provider === 'recaptcha_v2' && !tokenForLogin) {
        setCaptchaError(true)
        return
      }
      const result = await apiPost<LoginResponse>('/auth/login', {
        identifier: email, password,
        captcha_challenge_id: captchaChallenge?.challenge_id,
        captcha_answer: captchaAnswer,
        captcha_token: tokenForLogin,
      })
      setCaptchaError(false)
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
      if (captchaEnabled) {
        // A failed login with captcha on is most often a stale/failed
        // challenge: show the captcha error and mint a fresh one.
        setCaptchaError(true)
        if (captchaIsCustom) void fetchChallenge()
      }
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
          <h1>{panelName}</h1>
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
              {captchaIsCustom && (
                <div data-testid="login-captcha" className="login-captcha">
                  <p className="login-captcha-title">{labels.captchaTitle}</p>
                  {captchaChallenge ? (
                    <p data-testid="login-captcha-question">{captchaChallenge.question}</p>
                  ) : (
                    <p className="login-subtitle">…</p>
                  )}
                  <div className="form-group">
                    <label htmlFor="login-captcha-answer">{labels.captchaAnswer}</label>
                    <input
                      id="login-captcha-answer"
                      data-testid="login-captcha-answer"
                      type="text"
                      inputMode="text"
                      autoComplete="off"
                      value={captchaAnswer}
                      required
                      onChange={(event) => setCaptchaAnswer(event.target.value)}
                    />
                  </div>
                  <button
                    type="button"
                    data-testid="login-captcha-refresh"
                    className="login-link"
                    onClick={() => void fetchChallenge()}
                  >
                    {labels.captchaRefresh}
                  </button>
                </div>
              )}
              {captchaIsRecaptcha && (
                <div data-testid="login-captcha" className="login-captcha">
                  <p className="login-captcha-title">{labels.captchaTitle}</p>
                  {recaptchaState === 'failed' ? (
                    <p data-testid="login-recaptcha-error" role="alert" className="error-message">
                      {labels.captchaRecaptchaFailed}
                    </p>
                  ) : (
                    <>
                      <div data-testid="login-captcha-recaptcha" ref={recaptchaBoxRef} />
                      {captchaConfig?.provider === 'recaptcha_v3' && (
                        <p className="login-subtitle">{labels.captchaRecaptchaNote}</p>
                      )}
                    </>
                  )}
                </div>
              )}
              {captchaError && (
                <div data-testid="login-captcha-error" role="alert" className="error-message">
                  {labels.captchaFailed}
                </div>
              )}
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
              <div data-testid="login-social" className="login-social">
                {/* LMP-style divider (Login.css .social-divider, v3.0.18):
                    gradient title text between two hairlines, instead of
                    the small muted label. Same text, style only. */}
                <div
                  className="login-social-divider"
                  style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 15, fontWeight: 800, marginBottom: 10 }}
                >
                  <span aria-hidden="true" style={{ flex: 1, height: 1, background: 'linear-gradient(90deg, transparent, var(--accent) 50%, transparent)', opacity: 0.55 }} />
                  <span
                    style={{
                      background: 'var(--accent-gradient)',
                      WebkitBackgroundClip: 'text',
                      backgroundClip: 'text',
                      WebkitTextFillColor: 'transparent',
                      color: 'transparent',
                    }}
                  >
                    {labels.socialTitle}
                  </span>
                  <span aria-hidden="true" style={{ flex: 1, height: 1, background: 'linear-gradient(90deg, transparent, var(--accent) 50%, transparent)', opacity: 0.55 }} />
                </div>
                {socialError && (
                  <div data-testid="login-social-error" role="alert" className="error-message">
                    {labels.socialFailed}
                  </div>
                )}
                {telegramAvailable && (
                  <>
                    <SocialButton
                      provider="telegram"
                      testId="login-social-telegram"
                      disabled={socialBusy !== null}
                      onClick={() => void socialLogin('telegram')}
                    >
                      <TelegramIcon /> {labels.socialTelegram}
                    </SocialButton>
                    <div
                      data-testid="login-telegram-widget"
                      ref={telegramContainerRef}
                      hidden={!telegramWidgetShown}
                    >
                      <p className="login-subtitle">{labels.socialTelegramHint}</p>
                    </div>
                  </>
                )}
                {googleAvailable && (
                  <>
                    <SocialButton
                      provider="google"
                      testId="login-social-google"
                      disabled={socialBusy !== null}
                      onClick={() => void socialLogin('google')}
                    >
                      <GoogleIcon /> {labels.socialGoogle}
                    </SocialButton>
                    <div
                      data-testid="login-google-widget"
                      ref={googleContainerRef}
                      hidden={!googleWidgetShown}
                    >
                      <p className="login-subtitle">{labels.socialGoogleHint}</p>
                    </div>
                  </>
                )}
                {githubAvailable && (
                  <SocialButton
                    provider="github"
                    testId="login-social-github"
                    disabled={socialBusy !== null}
                    onClick={() => void socialLogin('github')}
                  >
                    <GitHubIcon /> {labels.socialGitHub}
                  </SocialButton>
                )}
                {!demoMode && socialConfig && !telegramAvailable && !googleAvailable && !githubAvailable && (
                  <p data-testid="login-social-unavailable" className="login-subtitle">
                    {labels.socialNotConfigured}
                  </p>
                )}
              </div>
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
