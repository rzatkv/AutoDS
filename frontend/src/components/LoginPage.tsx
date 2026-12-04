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
import { isAnimationPartEnabled } from './WeatherBackground'
import { displayName, findCityInCountry } from '../locationData'
import { formatWeatherLocation } from '../locationPrefs'
import { TEHRAN_LOCATION, type WeatherLocation, type WeatherState } from '../weather'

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
    demoHint: 'برای ورود نمایشی از این مشخصات استفاده کنید:',
    socialTitle: 'یا با حساب اجتماعی وارد شوید',
    socialTelegram: 'ورود با تلگرام',
    socialGoogle: 'ورود با گوگل',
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
    demoHint: 'Use these credentials to enter the demo:',
    socialTitle: 'Or sign in with a social account',
    socialTelegram: 'Sign in with Telegram',
    socialGoogle: 'Sign in with Google',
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

/** Brand marks for the social login buttons (round 3, item 11; user,
 * 2026-12-01): same style as LicenseManagerPro's Telegram/Google
 * buttons (LMP frontend/src/components/SocialBrandIcons.js,
 * v3.0.15) — small inline SVGs, no new dependency; lucide-react has no
 * brand icons. Google's G keeps its four brand colours; Telegram's
 * plane uses currentColor so the button's brand colour drives it. */
function TelegramIcon({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M2.01 21 23 12 2.01 3 2 10l15 2-15 2z" />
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
} as const

function SocialButton({
  provider,
  testId,
  disabled,
  onClick,
  children,
}: {
  provider: 'telegram' | 'google'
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

/** Login-page weather pill (round 14, worker 2): the admin's weather
 * city as country · province · city in the UI language — e.g.
 * «ایران · تهران · تهران» in fa, «Iran · Tehran · Tehran» in en —
 * plus the live temperature once the fetch succeeds. The pill NEVER
 * hides on a failed fetch: the place comes from the stored/default
 * location (always available, offline), and only the temperature
 * waits for live data — so a flaky Open-Meteo call can delay the
 * temperature, never the pill itself. */
export function formatWeatherPill(
  location: WeatherLocation,
  lang: 'fa' | 'en',
  temperatureC: number | null,
): string {
  const resolved = findCityInCountry(location.country, location.city)
  const place = resolved
    ? [resolved.country, resolved.province, resolved.city]
      .map((entry) => displayName(entry, lang))
      .join(' · ')
    : formatWeatherLocation(location, lang)
  if (temperatureC === null || temperatureC === undefined) return place
  const digits = Math.round(temperatureC).toLocaleString(lang === 'fa' ? 'fa-IR' : 'en-US')
  return `${place} · ${digits}°`
}

/** Glass pill in the login top-controls row (inline style, like the
 * social buttons — login.css belongs to another track). Theme-aware
 * via the same glass variables the topbar uses. */
const WEATHER_PILL_STYLE: CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 6,
  minHeight: 38,
  padding: '6px 12px',
  borderRadius: 999,
  background: 'var(--glass-menu)',
  border: '1px solid var(--glass-border)',
  color: 'var(--text)',
  fontSize: 13,
  fontWeight: 600,
  whiteSpace: 'nowrap',
  backdropFilter: 'blur(12px)',
  WebkitBackdropFilter: 'blur(12px)',
}

function WeatherPill({ weather, lang }: { weather: WeatherState | undefined; lang: 'fa' | 'en' }) {
  const location = weather?.location ?? TEHRAN_LOCATION
  const temperatureC = weather?.source === 'live' ? weather.temperatureC : null
  return (
    <div data-testid="login-weather-pill" style={WEATHER_PILL_STYLE}>
      {formatWeatherPill(location, lang, temperatureC)}
    </div>
  )
}

export function LoginPage({ weather }: { weather?: WeatherState }) {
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
  const [socialBusy, setSocialBusy] = useState<'telegram' | 'google' | null>(null)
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

  async function socialLogin(provider: 'telegram' | 'google') {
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
    const id = setInterval(() => {
      // ANIMATION TOGGLE (2026-12-04): the 'loginHero' part gates the
      // automatic rotation — the sibling-published html attribute is
      // read on every tick, so toggling OFF stops the rotation live
      // and toggling back ON resumes it without a remount. Manual dot
      // clicks still change the slide (user-initiated, not automatic
      // rotation); the entrance rise is gated in login.css.
      if (isAnimationPartEnabled('loginHero')) setSlide((s) => (s + 1) % labels.hero.length)
    }, 5000)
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
        <WeatherPill weather={weather} lang={lang === 'en' ? 'en' : 'fa'} />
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
          {demoMode && (
            <div data-testid="demo-credentials" className="demo-notice">
              {labels.demoHint} {DEMO_EMAIL} / {demoPassword()}
            </div>
          )}
          {loginError && (
            <div data-testid="login-error" role="alert" className="error-message">
              {loginError === 'banned' ? labels.banned : labels.invalidCredentials}
            </div>
          )}
          {step === 'code' ? (
            <div data-testid="login-2fa-step">
              <h1>{labels.twofaLoginTitle}</h1>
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
            </>
          )}
        </form>
        {/* Social login (LMP Login.js v3.0.17): its own panel beside
            the login form on wide screens — the buttons used to live
            inside the form and pushed the page past the viewport.
            Same condition and buttons, only the placement changed;
            auth logic is untouched. On phones the panel stacks below
            the form (see login.css). Telegram + Google only (user,
            2026-12-01) — no GitHub. */}
        {step === 'password' && (
          <div data-testid="login-social" className="social-panel login-anim">
            <div className="social-divider"><span>{labels.socialTitle}</span></div>
            <div className="social-row">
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
              {!demoMode && socialConfig && !telegramAvailable && !googleAvailable && (
                <p data-testid="login-social-unavailable" className="login-subtitle">
                  {labels.socialNotConfigured}
                </p>
              )}
            </div>
          </div>
        )}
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
