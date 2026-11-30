import { apiDelete, apiPost, apiPut } from '../api'
import { ConfirmDialog, Modal } from '../components/Modal'
import { SecuritySection } from '../components/SecuritySection'
import { ThemePicker } from '../components/ThemePicker'
import { useLiveQuery } from '../components/widgets'
import { useApp } from '../context'
import { registerCustomLanguage, strings, type Lang, type TranslationKey, unregisterCustomLanguage } from '../i18n'
import { t } from '../i18n'
import { LoadState, PageIntro } from './shared'
import { type FormEvent } from 'react'
import { useEffect, useState } from 'react'


type EmailSettingsShape = {
  smtp_host: string; smtp_port: number; smtp_username: string
  smtp_password_set: boolean; from_address: string; from_name: string
  use_tls: boolean; use_ssl: boolean; timeout_seconds: number; configured: boolean
}


/** Email (SMTP) settings — admin-only. Demo mode is session-local and
 * never actually sends mail (the test button just reports success). */
function EmailSection({ lang }: { lang: Lang }) {
  const { data, loading, error, retry } = useLiveQuery<EmailSettingsShape>('/settings/email', {
    smtp_host: '', smtp_port: 587, smtp_username: '', smtp_password_set: false,
    from_address: '', from_name: '', use_tls: true, use_ssl: false,
    timeout_seconds: 30, configured: false,
  })
  const [host, setHost] = useState('')
  const [port, setPort] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [fromAddress, setFromAddress] = useState('')
  const [fromName, setFromName] = useState('')
  const [useTls, setUseTls] = useState(true)
  const [useSsl, setUseSsl] = useState(false)
  const [timeout, setTimeout] = useState('')
  const [saved, setSaved] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [testTo, setTestTo] = useState('')
  const [testResult, setTestResult] = useState<'sent' | 'failed' | null>(null)
  const [testError, setTestError] = useState<string | null>(null)

  async function save() {
    setSaved(false)
    setSaveError(null)
    try {
      await apiPut('/settings/email/update', {
        smtp_host: host || data.smtp_host,
        smtp_port: port ? Number(port) : data.smtp_port,
        smtp_username: username || data.smtp_username,
        ...(password ? { smtp_password: password } : {}),
        from_address: fromAddress || data.from_address,
        from_name: fromName || data.from_name,
        use_tls: useTls, use_ssl: useSsl,
        timeout_seconds: timeout ? Number(timeout) : data.timeout_seconds,
      })
      setSaved(true)
      retry()
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : String(err))
    }
  }

  async function sendTest() {
    setTestResult(null)
    setTestError(null)
    try {
      await apiPost('/settings/email/test', { to: testTo })
      setTestResult('sent')
    } catch (err) {
      setTestResult('failed')
      setTestError(err instanceof Error ? err.message : String(err))
    }
  }

  return (
    <section data-testid="email-settings-section" className="glass-card chart-card" aria-label={t(lang, 'emailSettings')}>
      <h3 className="chart-title">{t(lang, 'emailSettings')}</h3>
      <LoadState loading={loading} error={error} onRetry={retry} />
      {!loading && !error && (
        <form
          data-testid="email-settings-form"
          onSubmit={(event: FormEvent) => { event.preventDefault(); save() }}
          className="settings-form"
        >
          <div className="form-group">
            <label htmlFor="email-smtp-host">{t(lang, 'smtpHost')}</label>
            <input id="email-smtp-host" data-testid="email-smtp-host" value={host || data.smtp_host}
              onChange={(event) => setHost(event.target.value)} />
          </div>
          <div className="form-group">
            <label htmlFor="email-smtp-port">{t(lang, 'smtpPort')}</label>
            <input id="email-smtp-port" data-testid="email-smtp-port" value={port || String(data.smtp_port)}
              onChange={(event) => setPort(event.target.value)} inputMode="numeric" />
          </div>
          <div className="form-group">
            <label htmlFor="email-smtp-username">{t(lang, 'smtpUsername')}</label>
            <input id="email-smtp-username" data-testid="email-smtp-username" value={username || data.smtp_username}
              onChange={(event) => setUsername(event.target.value)} />
          </div>
          <div className="form-group">
            <label htmlFor="email-smtp-password">{t(lang, 'smtpPassword')}</label>
            <input id="email-smtp-password" data-testid="email-smtp-password" type="password"
              value={password} onChange={(event) => setPassword(event.target.value)}
              placeholder={data.smtp_password_set ? t(lang, 'passwordSet') : ''} autoComplete="new-password" />
          </div>
          <div className="form-group">
            <label htmlFor="email-from-address">{t(lang, 'fromAddress')}</label>
            <input id="email-from-address" data-testid="email-from-address" value={fromAddress || data.from_address}
              onChange={(event) => setFromAddress(event.target.value)} />
          </div>
          <div className="form-group">
            <label htmlFor="email-from-name">{t(lang, 'fromName')}</label>
            <input id="email-from-name" data-testid="email-from-name" value={fromName || data.from_name}
              onChange={(event) => setFromName(event.target.value)} />
          </div>
          <div className="form-group">
            <label>
              <input type="checkbox" checked={useTls}
                onChange={(event) => { setUseTls(event.target.checked); if (event.target.checked) setUseSsl(false) }} />
              {' '}{t(lang, 'useTls')}
            </label>
            <label>
              <input type="checkbox" checked={useSsl}
                onChange={(event) => { setUseSsl(event.target.checked); if (event.target.checked) setUseTls(false) }} />
              {' '}{t(lang, 'useSsl')}
            </label>
          </div>
          <div className="form-group">
            <label htmlFor="email-timeout">{t(lang, 'timeoutSeconds')}</label>
            <input id="email-timeout" data-testid="email-timeout" value={timeout || String(data.timeout_seconds)}
              onChange={(event) => setTimeout(event.target.value)} inputMode="numeric" />
          </div>
          <button data-testid="email-settings-save" type="submit" className="btn-primary">{t(lang, 'save')}</button>
        </form>
      )}
      {saved && <p data-testid="email-settings-saved" className="success-message">{t(lang, 'saved')}</p>}
      {saveError && <p data-testid="email-settings-error" role="alert" className="error-message">{t(lang, 'loadError')}: {saveError}</p>}
      <div className="toolbar">
        <input data-testid="email-test-to" value={testTo}
          onChange={(event) => setTestTo(event.target.value)}
          placeholder={t(lang, 'email')} type="email" />
        <button data-testid="email-test-send" type="button" onClick={sendTest}
          className="btn-ghost">{t(lang, 'sendTestEmail')}</button>
      </div>
      {testResult === 'sent' && <p data-testid="email-test-result" className="success-message">{t(lang, 'testEmailSent')}</p>}
      {testResult === 'failed' && (
        <p data-testid="email-test-result" role="alert" className="error-message">
          {t(lang, 'testEmailFailed')}{testError ? `: ${testError}` : ''}
        </p>
      )}
    </section>
  )
}


/** Panel domain — admin-only. Reset links and the WHMCS module iframe
 * are built from this value. */
function SiteSection({ lang }: { lang: Lang }) {
  const { data, loading, error, retry } = useLiveQuery<{ panel_domain: string }>(
    '/settings/site', { panel_domain: '' },
  )
  const [domain, setDomain] = useState('')
  const [saved, setSaved] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)

  async function save() {
    setSaved(false)
    setSaveError(null)
    try {
      await apiPut('/settings/site/update', { panel_domain: domain || data.panel_domain })
      setSaved(true)
      retry()
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : String(err))
    }
  }

  const current = domain || data.panel_domain
  return (
    <section data-testid="site-settings-section" className="glass-card chart-card" aria-label={t(lang, 'panelDomain')}>
      <h3 className="chart-title">{t(lang, 'panelDomain')}</h3>
      <LoadState loading={loading} error={error} onRetry={retry} />
      {!loading && !error && (
        <form
          data-testid="site-settings-form"
          onSubmit={(event: FormEvent) => { event.preventDefault(); save() }}
          className="settings-form"
        >
          <div className="form-group">
            <label htmlFor="site-panel-domain">{t(lang, 'panelDomain')}</label>
            <input id="site-panel-domain" data-testid="site-domain-input" value={current}
              onChange={(event) => setDomain(event.target.value)}
              placeholder="https://panel.example.com" inputMode="url" />
          </div>
          <p className="settings-meta">{t(lang, 'panelDomainHint')}</p>
          {current && (
            <p className="settings-meta" data-testid="site-domain-example">
              {current}/#/reset-password?token=…
            </p>
          )}
          <button data-testid="site-domain-save" type="submit" className="btn-primary">{t(lang, 'save')}</button>
        </form>
      )}
      {saved && <p data-testid="site-domain-saved" className="success-message">{t(lang, 'panelDomainSaved')}</p>}
      {saveError && <p data-testid="site-domain-error" role="alert" className="error-message">{t(lang, 'loadError')}: {saveError}</p>}
    </section>
  )
}


/** Stored secrets are NEVER displayed: the API returns only a
 * configured/not-configured flag, the input stays empty, and an empty
 * input keeps the stored value. */
function SecretFlag({ configured, lang }: { configured: boolean; lang: Lang }) {
  return (
    <span className={`secret-status${configured ? '' : ' not-configured'}`}>
      <span className="secret-dot" aria-hidden="true" />
      {configured ? t(lang, 'secretConfigured') : t(lang, 'secretNotConfigured')}
    </span>
  )
}

function TelegramSection({ lang }: { lang: Lang }) {
  const fallback = { enabled: false, chat_id: '', bot_token_configured: false }
  const { data, loading, error, retry } = useLiveQuery<typeof fallback>('/settings/telegram', fallback)
  const cfg = { ...fallback, ...data }
  const [enabled, setEnabled] = useState(false)
  const [chatId, setChatId] = useState('')
  const [token, setToken] = useState('')
  const [saved, setSaved] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)

  async function save() {
    setSaved(false)
    setSaveError(null)
    try {
      await apiPut('/settings/telegram/update', {
        enabled, chat_id: chatId || cfg.chat_id, ...(token ? { bot_token: token } : {}),
      })
      setToken('')
      setSaved(true)
      retry()
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : String(err))
    }
  }

  return (
    <section data-testid="telegram-settings-section" className="glass-card chart-card" aria-label={t(lang, 'telegramSettings')}>
      <h3 className="chart-title">{t(lang, 'telegramSettings')}</h3>
      <LoadState loading={loading} error={error} onRetry={retry} />
      {!loading && !error && (
        <form className="settings-form" onSubmit={(event: FormEvent) => { event.preventDefault(); save() }}>
          <div className="form-group">
            <label>
              <input type="checkbox" checked={enabled || cfg.enabled} onChange={(event) => setEnabled(event.target.checked)} />
              {' '}{t(lang, 'enabled')}
            </label>
          </div>
          <div className="form-group">
            <label htmlFor="telegram-chat-id">{t(lang, 'telegramChatId')}</label>
            <input id="telegram-chat-id" data-testid="telegram-chat-id" value={chatId || cfg.chat_id}
              onChange={(event) => setChatId(event.target.value)} />
          </div>
          <div className="form-group">
            <label htmlFor="telegram-bot-token">{t(lang, 'telegramBotToken')}</label>
            <input id="telegram-bot-token" data-testid="telegram-bot-token" type="password" value={token}
              onChange={(event) => setToken(event.target.value)} autoComplete="new-password"
              placeholder={cfg.bot_token_configured ? '••••••••' : ''} />
            <SecretFlag configured={cfg.bot_token_configured} lang={lang} />
            <p className="settings-meta">{t(lang, 'secretHint')}</p>
          </div>
          <button data-testid="telegram-settings-save" type="submit" className="btn-primary">{t(lang, 'save')}</button>
        </form>
      )}
      {saved && <p data-testid="telegram-settings-saved" className="success-message">{t(lang, 'saved')}</p>}
      {saveError && <p data-testid="telegram-settings-error" role="alert" className="error-message">{t(lang, 'loadError')}: {saveError}</p>}
    </section>
  )
}

function SmsSection({ lang }: { lang: Lang }) {
  const fallback = { enabled: false, provider: '', sender: '', api_key_configured: false }
  const { data, loading, error, retry } = useLiveQuery<typeof fallback>('/settings/sms', fallback)
  const cfg = { ...fallback, ...data }
  const [enabled, setEnabled] = useState(false)
  const [provider, setProvider] = useState('')
  const [sender, setSender] = useState('')
  const [apiKey, setApiKey] = useState('')
  const [saved, setSaved] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)

  async function save() {
    setSaved(false)
    setSaveError(null)
    try {
      await apiPut('/settings/sms/update', {
        enabled, provider: provider || cfg.provider, sender: sender || cfg.sender,
        ...(apiKey ? { api_key: apiKey } : {}),
      })
      setApiKey('')
      setSaved(true)
      retry()
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : String(err))
    }
  }

  return (
    <section data-testid="sms-settings-section" className="glass-card chart-card" aria-label={t(lang, 'smsSettings')}>
      <h3 className="chart-title">{t(lang, 'smsSettings')}</h3>
      <LoadState loading={loading} error={error} onRetry={retry} />
      {!loading && !error && (
        <form className="settings-form" onSubmit={(event: FormEvent) => { event.preventDefault(); save() }}>
          <div className="form-group">
            <label>
              <input type="checkbox" checked={enabled || cfg.enabled} onChange={(event) => setEnabled(event.target.checked)} />
              {' '}{t(lang, 'enabled')}
            </label>
          </div>
          <div className="form-group">
            <label htmlFor="sms-provider">{t(lang, 'smsProvider')}</label>
            <input id="sms-provider" data-testid="sms-provider" value={provider || cfg.provider}
              onChange={(event) => setProvider(event.target.value)} placeholder="ippanel" />
          </div>
          <div className="form-group">
            <label htmlFor="sms-sender">{t(lang, 'smsSender')}</label>
            <input id="sms-sender" data-testid="sms-sender" value={sender || cfg.sender}
              onChange={(event) => setSender(event.target.value)} />
          </div>
          <div className="form-group">
            <label htmlFor="sms-api-key">{t(lang, 'smsApiKey')}</label>
            <input id="sms-api-key" data-testid="sms-api-key" type="password" value={apiKey}
              onChange={(event) => setApiKey(event.target.value)} autoComplete="new-password"
              placeholder={cfg.api_key_configured ? '••••••••' : ''} />
            <SecretFlag configured={cfg.api_key_configured} lang={lang} />
            <p className="settings-meta">{t(lang, 'secretHint')}</p>
          </div>
          <button data-testid="sms-settings-save" type="submit" className="btn-primary">{t(lang, 'save')}</button>
        </form>
      )}
      {saved && <p data-testid="sms-settings-saved" className="success-message">{t(lang, 'saved')}</p>}
      {saveError && <p data-testid="sms-settings-error" role="alert" className="error-message">{t(lang, 'loadError')}: {saveError}</p>}
    </section>
  )
}

function WebhooksSection({ lang }: { lang: Lang }) {
  const fallback = { enabled: false, url: '', events: [] as string[], secret_configured: false }
  const { data, loading, error, retry } = useLiveQuery<typeof fallback>('/settings/webhooks', fallback)
  const cfg = { ...fallback, ...data, events: data.events ?? [] }
  const [enabled, setEnabled] = useState(false)
  const [url, setUrl] = useState('')
  const [events, setEvents] = useState('')
  const [secret, setSecret] = useState('')
  const [saved, setSaved] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)

  async function save() {
    setSaved(false)
    setSaveError(null)
    try {
      await apiPut('/settings/webhooks/update', {
        enabled, url: url || cfg.url,
        events: (events || cfg.events.join(', ')).split(',').map((e) => e.trim()).filter(Boolean),
        ...(secret ? { secret } : {}),
      })
      setSecret('')
      setSaved(true)
      retry()
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : String(err))
    }
  }

  return (
    <section data-testid="webhooks-settings-section" className="glass-card chart-card" aria-label={t(lang, 'webhookSettings')}>
      <h3 className="chart-title">{t(lang, 'webhookSettings')}</h3>
      <LoadState loading={loading} error={error} onRetry={retry} />
      {!loading && !error && (
        <form className="settings-form" onSubmit={(event: FormEvent) => { event.preventDefault(); save() }}>
          <div className="form-group">
            <label>
              <input type="checkbox" checked={enabled || cfg.enabled} onChange={(event) => setEnabled(event.target.checked)} />
              {' '}{t(lang, 'enabled')}
            </label>
          </div>
          <div className="form-group">
            <label htmlFor="webhook-url">{t(lang, 'webhookUrl')}</label>
            <input id="webhook-url" data-testid="webhook-url" value={url || cfg.url}
              onChange={(event) => setUrl(event.target.value)} placeholder="https://example.com/hook" inputMode="url" />
          </div>
          <div className="form-group">
            <label htmlFor="webhook-events">{t(lang, 'webhookEvents')}</label>
            <input id="webhook-events" data-testid="webhook-events" value={events || cfg.events.join(', ')}
              onChange={(event) => setEvents(event.target.value)} />
          </div>
          <div className="form-group">
            <label htmlFor="webhook-secret">{t(lang, 'webhookSecret')}</label>
            <input id="webhook-secret" data-testid="webhook-secret" type="password" value={secret}
              onChange={(event) => setSecret(event.target.value)} autoComplete="new-password"
              placeholder={cfg.secret_configured ? '••••••••' : ''} />
            <SecretFlag configured={cfg.secret_configured} lang={lang} />
            <p className="settings-meta">{t(lang, 'secretHint')}</p>
          </div>
          <button data-testid="webhooks-settings-save" type="submit" className="btn-primary">{t(lang, 'save')}</button>
        </form>
      )}
      {saved && <p data-testid="webhooks-settings-saved" className="success-message">{t(lang, 'saved')}</p>}
      {saveError && <p data-testid="webhooks-settings-error" role="alert" className="error-message">{t(lang, 'loadError')}: {saveError}</p>}
    </section>
  )
}

function SocialLoginSection({ lang }: { lang: Lang }) {
  const fallback = {
    telegram_enabled: false, telegram_bot_username: '', telegram_bot_token_configured: false,
    google_enabled: false, google_client_id: '', google_client_secret_configured: false,
  }
  const { data, loading, error, retry } = useLiveQuery<typeof fallback>('/settings/social-login', fallback)
  const cfg = { ...fallback, ...data }
  const [telegramEnabled, setTelegramEnabled] = useState(false)
  const [botUsername, setBotUsername] = useState('')
  const [botToken, setBotToken] = useState('')
  const [googleEnabled, setGoogleEnabled] = useState(false)
  const [clientId, setClientId] = useState('')
  const [clientSecret, setClientSecret] = useState('')
  const [saved, setSaved] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)

  async function save() {
    setSaved(false)
    setSaveError(null)
    try {
      await apiPut('/settings/social-login/update', {
        telegram_enabled: telegramEnabled || cfg.telegram_enabled,
        telegram_bot_username: botUsername || cfg.telegram_bot_username,
        ...(botToken ? { telegram_bot_token: botToken } : {}),
        google_enabled: googleEnabled || cfg.google_enabled,
        google_client_id: clientId || cfg.google_client_id,
        ...(clientSecret ? { google_client_secret: clientSecret } : {}),
      })
      setBotToken('')
      setClientSecret('')
      setSaved(true)
      retry()
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : String(err))
    }
  }

  return (
    <section data-testid="social-login-settings-section" className="glass-card chart-card" aria-label={t(lang, 'socialLoginSettings')}>
      <h3 className="chart-title">{t(lang, 'socialLoginSettings')}</h3>
      <LoadState loading={loading} error={error} onRetry={retry} />
      {!loading && !error && (
        <form className="settings-form" onSubmit={(event: FormEvent) => { event.preventDefault(); save() }}>
          <div className="form-group">
            <label>
              <input type="checkbox" checked={telegramEnabled || cfg.telegram_enabled} onChange={(event) => setTelegramEnabled(event.target.checked)} />
              {' '}{t(lang, 'telegramLogin')}
            </label>
          </div>
          <div className="form-group">
            <label htmlFor="social-telegram-username">{t(lang, 'telegramBotUsername')}</label>
            <input id="social-telegram-username" data-testid="social-telegram-username" value={botUsername || cfg.telegram_bot_username}
              onChange={(event) => setBotUsername(event.target.value)} />
          </div>
          <div className="form-group">
            <label htmlFor="social-telegram-token">{t(lang, 'telegramBotToken')}</label>
            <input id="social-telegram-token" data-testid="social-telegram-token" type="password" value={botToken}
              onChange={(event) => setBotToken(event.target.value)} autoComplete="new-password"
              placeholder={cfg.telegram_bot_token_configured ? '••••••••' : ''} />
            <SecretFlag configured={cfg.telegram_bot_token_configured} lang={lang} />
          </div>
          <div className="form-group">
            <label>
              <input type="checkbox" checked={googleEnabled || cfg.google_enabled} onChange={(event) => setGoogleEnabled(event.target.checked)} />
              {' '}{t(lang, 'googleLogin')}
            </label>
          </div>
          <div className="form-group">
            <label htmlFor="social-google-client-id">{t(lang, 'googleClientId')}</label>
            <input id="social-google-client-id" data-testid="social-google-client-id" value={clientId || cfg.google_client_id}
              onChange={(event) => setClientId(event.target.value)} />
          </div>
          <div className="form-group">
            <label htmlFor="social-google-client-secret">{t(lang, 'googleClientSecret')}</label>
            <input id="social-google-client-secret" data-testid="social-google-client-secret" type="password" value={clientSecret}
              onChange={(event) => setClientSecret(event.target.value)} autoComplete="new-password"
              placeholder={cfg.google_client_secret_configured ? '••••••••' : ''} />
            <SecretFlag configured={cfg.google_client_secret_configured} lang={lang} />
            <p className="settings-meta">{t(lang, 'secretHint')}</p>
          </div>
          <button data-testid="social-login-settings-save" type="submit" className="btn-primary">{t(lang, 'save')}</button>
        </form>
      )}
      {saved && <p data-testid="social-login-settings-saved" className="success-message">{t(lang, 'saved')}</p>}
      {saveError && <p data-testid="social-login-settings-error" role="alert" className="error-message">{t(lang, 'loadError')}: {saveError}</p>}
    </section>
  )
}

/** Captcha like LMP (Settings.js): custom captcha with several models
 * (math / text / reverse) + Google reCAPTCHA v2 and v3 + enable flag.
 * In demo mode it stays off/mock so demo login stays frictionless. */
function CaptchaSection({ lang }: { lang: Lang }) {
  const fallback = { enabled: false, provider: 'off', recaptcha_site_key: '', recaptcha_secret_configured: false, custom_models: [] as string[] }
  const { data, loading, error, retry } = useLiveQuery<typeof fallback>('/settings/captcha', fallback)
  const cfg = { ...fallback, ...data, custom_models: data.custom_models ?? [] }
  const [enabled, setEnabled] = useState(false)
  const [provider, setProvider] = useState('')
  const [siteKey, setSiteKey] = useState('')
  const [secret, setSecret] = useState('')
  const [models, setModels] = useState<ReadonlySet<string> | null>(null)
  const [saved, setSaved] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)

  const activeProvider = provider || cfg.provider
  const activeModels = models ?? new Set(cfg.custom_models)

  function toggleModel(model: string) {
    setModels((prev) => {
      const base = prev ?? new Set(cfg.custom_models)
      const next = new Set(base)
      if (next.has(model)) next.delete(model)
      else next.add(model)
      return next
    })
  }

  async function save() {
    setSaved(false)
    setSaveError(null)
    try {
      await apiPut('/settings/captcha/update', {
        enabled, provider: activeProvider,
        recaptcha_site_key: siteKey || cfg.recaptcha_site_key,
        ...(secret ? { recaptcha_secret: secret } : {}),
        custom_models: [...activeModels],
      })
      setSecret('')
      setSaved(true)
      retry()
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : String(err))
    }
  }

  return (
    <section data-testid="captcha-settings-section" className="glass-card chart-card" aria-label={t(lang, 'captchaSettings')}>
      <h3 className="chart-title">{t(lang, 'captchaSettings')}</h3>
      <p className="settings-meta">{t(lang, 'captchaHint')}</p>
      <LoadState loading={loading} error={error} onRetry={retry} />
      {!loading && !error && (
        <form className="settings-form" onSubmit={(event: FormEvent) => { event.preventDefault(); save() }}>
          <div className="form-group">
            <label>
              <input type="checkbox" checked={enabled || cfg.enabled} onChange={(event) => setEnabled(event.target.checked)} />
              {' '}{t(lang, 'enabled')}
            </label>
          </div>
          <div className="form-group">
            <label htmlFor="captcha-provider">{t(lang, 'captchaProvider')}</label>
            <select id="captcha-provider" data-testid="captcha-provider" value={activeProvider}
              onChange={(event) => setProvider(event.target.value)}>
              <option value="off">{t(lang, 'captchaOff')}</option>
              <option value="custom">{t(lang, 'captchaCustom')}</option>
              <option value="recaptcha_v2">{t(lang, 'captchaRecaptchaV2')}</option>
              <option value="recaptcha_v3">{t(lang, 'captchaRecaptchaV3')}</option>
            </select>
          </div>
          {activeProvider === 'custom' && (
            <div className="form-group">
              <span className="form-label">{t(lang, 'captchaModels')}</span>
              <div className="chip-list" data-testid="captcha-models">
                {(['math', 'text', 'reverse'] as const).map((model) => (
                  <button
                    key={model}
                    type="button"
                    data-testid={`captcha-model-${model}`}
                    className="perm-chip"
                    aria-pressed={activeModels.has(model)}
                    onClick={() => toggleModel(model)}
                  >
                    {activeModels.has(model) ? '✓ ' : ''}{t(lang, model === 'math' ? 'captchaModelMath' : model === 'text' ? 'captchaModelText' : 'captchaModelReverse')}
                  </button>
                ))}
              </div>
            </div>
          )}
          {(activeProvider === 'recaptcha_v2' || activeProvider === 'recaptcha_v3') && (
            <>
              <div className="form-group">
                <label htmlFor="captcha-site-key">{t(lang, 'recaptchaSiteKey')}</label>
                <input id="captcha-site-key" data-testid="captcha-site-key" value={siteKey || cfg.recaptcha_site_key}
                  onChange={(event) => setSiteKey(event.target.value)} />
              </div>
              <div className="form-group">
                <label htmlFor="captcha-secret">{t(lang, 'recaptchaSecret')}</label>
                <input id="captcha-secret" data-testid="captcha-secret" type="password" value={secret}
                  onChange={(event) => setSecret(event.target.value)} autoComplete="new-password"
                  placeholder={cfg.recaptcha_secret_configured ? '••••••••' : ''} />
                <SecretFlag configured={cfg.recaptcha_secret_configured} lang={lang} />
                <p className="settings-meta">{t(lang, 'secretHint')}</p>
              </div>
            </>
          )}
          <button data-testid="captcha-settings-save" type="submit" className="btn-primary">{t(lang, 'save')}</button>
        </form>
      )}
      {saved && <p data-testid="captcha-settings-saved" className="success-message">{t(lang, 'saved')}</p>}
      {saveError && <p data-testid="captcha-settings-error" role="alert" className="error-message">{t(lang, 'loadError')}: {saveError}</p>}
    </section>
  )
}

type ManagedLanguage = {
  code: string
  name: string
  direction: 'rtl' | 'ltr'
  strings: Record<string, string>
  is_active?: boolean
  builtin?: boolean
}

/** Seed strings from the current frontend i18n key set (the same set
 * the backend seeds from in languages_seed.py). Used as the fa/en
 * fallback while the mock has no /languages data yet. */
function seededLanguages(): ManagedLanguage[] {
  const fa: Record<string, string> = {}
  const en: Record<string, string> = {}
  for (const [key, value] of Object.entries(strings)) {
    fa[key] = value.fa
    en[key] = value.en
  }
  return [
    { code: 'fa', name: 'فارسی', direction: 'rtl', strings: fa, builtin: true },
    { code: 'en', name: 'English', direction: 'ltr', strings: en, builtin: true },
  ]
}

function LanguageFormModal({ lang, language, onClose, onSaved }: {
  lang: Lang
  language: ManagedLanguage | null
  onClose: () => void
  onSaved: (language: ManagedLanguage) => void
}) {
  const [code, setCode] = useState(language?.code ?? '')
  const [name, setName] = useState(language?.name ?? '')
  const [direction, setDirection] = useState<'rtl' | 'ltr'>(language?.direction ?? 'ltr')
  const [search, setSearch] = useState('')
  const [edited, setEdited] = useState<Record<string, string>>(language?.strings ?? {})
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const keys = Object.keys(strings).filter((key) => key.toLowerCase().includes(search.trim().toLowerCase()))

  async function save() {
    setError(null)
    setBusy(true)
    try {
      if (language) {
        await apiPut(`/languages/${language.code}`, { name, direction, strings: edited })
        onSaved({ ...language, name, direction, strings: edited })
      } else {
        await apiPost('/languages/create', { code, name, direction, strings: edited })
        onSaved({ code, name, direction, strings: edited })
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      title={language ? t(lang, 'editLanguage') : t(lang, 'addLanguage')}
      onClose={onClose}
      testId="language-form-modal"
      footer={(
        <>
          <button type="button" className="btn-ghost" onClick={onClose}>{t(lang, 'cancel')}</button>
          <button type="button" data-testid="language-form-submit" className="btn-primary" disabled={busy || (!language && !code.trim())} onClick={save}>
            {t(lang, 'save')}
          </button>
        </>
      )}
    >
      <form className="settings-form" onSubmit={(event) => { event.preventDefault(); save() }}>
        {!language && (
          <div className="form-group">
            <label htmlFor="language-code">{t(lang, 'languageCode')}</label>
            <input id="language-code" data-testid="language-code" value={code}
              onChange={(event) => setCode(event.target.value)} placeholder="de" />
          </div>
        )}
        <div className="form-group">
          <label htmlFor="language-name">{t(lang, 'languageName')}</label>
          <input id="language-name" data-testid="language-name" value={name}
            onChange={(event) => setName(event.target.value)} placeholder="Deutsch" />
        </div>
        <div className="form-group">
          <label htmlFor="language-direction">{t(lang, 'languageDirection')}</label>
          <select id="language-direction" data-testid="language-direction" value={direction}
            onChange={(event) => setDirection(event.target.value as 'rtl' | 'ltr')}>
            <option value="rtl">{t(lang, 'directionRtl')}</option>
            <option value="ltr">{t(lang, 'directionLtr')}</option>
          </select>
        </div>
        <div className="form-group">
          <span className="form-label">{t(lang, 'translationEditor')}</span>
          <input
            className="lang-editor-search"
            data-testid="language-key-search"
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={t(lang, 'searchKeys')}
            aria-label={t(lang, 'searchKeys')}
          />
          <div className="lang-editor">
            {keys.map((key) => (
              <div key={key} className="lang-editor-row">
                <label className="key-cell" htmlFor={`lang-str-${key}`}>{key}</label>
                <input
                  id={`lang-str-${key}`}
                  data-testid={`lang-str-${key}`}
                  value={edited[key] ?? ''}
                  onChange={(event) => setEdited((prev) => ({ ...prev, [key]: event.target.value }))}
                />
              </div>
            ))}
          </div>
        </div>
        {error && <p data-testid="language-form-error" role="alert" className="error-message">{t(lang, 'saveFailed')}: {error}</p>}
      </form>
    </Modal>
  )
}

/** Widget settings (user, 2026-11-30): how many rows dashboard list
 * widgets show before scrolling inside (default 5, 1..20). Persisted
 * via GET/PUT /settings/widgets like the other integration sections;
 * the dashboard reads it with useWidgetRows and applies the cap live. */
function WidgetSettingsSection({ lang }: { lang: Lang }) {
  const fallback = { rows_visible: 5 }
  const { data, loading, error, retry } = useLiveQuery<typeof fallback>('/settings/widgets', fallback)
  const cfg = { ...fallback, ...data }
  const [rowsVisible, setRowsVisible] = useState<number | ''>('')
  const [saved, setSaved] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)

  async function save() {
    setSaved(false)
    setSaveError(null)
    const value = rowsVisible === '' ? cfg.rows_visible : rowsVisible
    const clamped = Math.min(20, Math.max(1, Math.floor(value) || 5))
    try {
      await apiPut('/settings/widgets/update', { rows_visible: clamped })
      setRowsVisible('')
      setSaved(true)
      retry()
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : String(err))
    }
  }

  return (
    <section data-testid="widget-settings-section" className="glass-card chart-card" aria-label={t(lang, 'widgetSettings')}>
      <h3 className="chart-title">{t(lang, 'widgetSettings')}</h3>
      <LoadState loading={loading} error={error} onRetry={retry} />
      {!loading && !error && (
        <form className="settings-form" onSubmit={(event: FormEvent) => { event.preventDefault(); save() }}>
          <div className="form-group">
            <label htmlFor="widget-rows-visible">{t(lang, 'widgetRowsVisible')}</label>
            <input id="widget-rows-visible" data-testid="widget-rows-visible" type="number"
              min={1} max={20} step={1} value={rowsVisible === '' ? cfg.rows_visible : rowsVisible}
              onChange={(event) => setRowsVisible(event.target.value === '' ? '' : Number(event.target.value))} />
            <p className="settings-meta">{t(lang, 'widgetRowsVisibleHint')}</p>
          </div>
          <button data-testid="widget-settings-save" type="submit" className="btn-primary">{t(lang, 'save')}</button>
        </form>
      )}
      {saved && <p data-testid="widget-settings-saved" className="success-message">{t(lang, 'saved')}</p>}
      {saveError && <p data-testid="widget-settings-error" role="alert" className="error-message">{t(lang, 'loadError')}: {saveError}</p>}
    </section>
  )
}

/** Languages management, ported from LMP's language system: managed
 * language list (fa/en seeded), add a custom language, edit/delete
 * custom languages, fa/en parity check (missing keys per language). */
function LanguagesSection({ lang }: { lang: Lang }) {
  const { data, loading, error, retry } = useLiveQuery<{ languages: ManagedLanguage[] }>('/languages', { languages: [] })
  const [local, setLocal] = useState<ManagedLanguage[] | null>(null)
  const [editing, setEditing] = useState<ManagedLanguage | null>(null)
  const [creating, setCreating] = useState(false)
  const [pendingDelete, setPendingDelete] = useState<ManagedLanguage | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [failed, setFailed] = useState<string | null>(null)

  const apiLanguages = data.languages ?? []
  const languages = local ?? (apiLanguages.length > 0 ? apiLanguages : seededLanguages())
  const allKeys = Object.keys(strings)

  function missingCount(language: ManagedLanguage): number {
    const provided = language.strings ?? {}
    return allKeys.filter((key) => !(key in provided) || provided[key] === '').length
  }

  async function remove(language: ManagedLanguage) {
    setFailed(null)
    try {
      await apiDelete(`/languages/${language.code}`)
      if (language.code !== 'fa' && language.code !== 'en') unregisterCustomLanguage(language.code)
      setLocal(languages.filter((l) => l.code !== language.code))
      setNotice(t(lang, 'languageDeleted'))
      retry()
    } catch (err) {
      setFailed(err instanceof Error ? err.message : String(err))
    } finally {
      setPendingDelete(null)
    }
  }

  return (
    <section data-testid="languages-section" className="glass-card chart-card" aria-label={t(lang, 'languages')}>
      <h3 className="chart-title">{t(lang, 'languages')}</h3>
      <LoadState loading={loading} error={error} onRetry={retry} />
      {!loading && !error && (
        <>
          <div className="toolbar">
            <button type="button" data-testid="language-add" className="btn-primary" onClick={() => setCreating(true)}>
              {t(lang, 'addLanguage')}
            </button>
          </div>
          {languages.length === 0 ? (
            <p data-testid="languages-empty" className="dashboard-empty">{t(lang, 'noLanguages')}</p>
          ) : (
            <ul className="settings-row-list" data-testid="languages-list">
              {languages.map((language) => {
                const missing = missingCount(language)
                const builtin = language.builtin || language.code === 'fa' || language.code === 'en'
                return (
                  <li key={language.code} className="settings-row" data-testid={`language-${language.code}`}>
                    <div className="row-main">
                      <div className="row-title">{language.name} · {language.code}</div>
                      <div className="row-sub">
                        {builtin ? t(lang, 'builtIn') : t(lang, 'customLanguage')}
                        {' · '}{language.direction}
                      </div>
                    </div>
                    <span data-testid={`language-missing-${language.code}`} className={`missing-keys${missing > 0 ? ' warn' : ''}`}>
                      {t(lang, 'missingKeys')}: {missing}
                    </span>
                    <div className="row-actions">
                      <button type="button" data-testid={`language-edit-${language.code}`} className="btn-ghost" onClick={() => setEditing(language)}>
                        {t(lang, 'edit')}
                      </button>
                      {!builtin && (
                        <button type="button" data-testid={`language-delete-${language.code}`} className="btn-ghost" onClick={() => setPendingDelete(language)}>
                          {t(lang, 'delete')}
                        </button>
                      )}
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </>
      )}
      {notice && <p data-testid="languages-notice" className="success-message">{notice}</p>}
      {failed && <p data-testid="languages-error" role="alert" className="error-message">{t(lang, 'saveFailed')}: {failed}</p>}
      {(creating || editing) && (
        <LanguageFormModal
          lang={lang}
          language={editing}
          onClose={() => { setCreating(false); setEditing(null) }}
          onSaved={(saved) => {
            // A custom language becomes usable immediately: register it
            // so the header toggle offers it without a reload.
            if (saved.code !== 'fa' && saved.code !== 'en') {
              registerCustomLanguage(saved.code, saved.name, saved.direction, saved.strings ?? {})
            }
            setLocal((prev) => {
              const base = prev ?? (apiLanguages.length > 0 ? apiLanguages : seededLanguages())
              if (editing) return base.map((l) => (l.code === saved.code ? saved : l))
              return [...base, saved]
            })
            setNotice(t(lang, editing ? 'languageUpdated' : 'languageCreated'))
            setCreating(false)
            setEditing(null)
            retry()
          }}
        />
      )}
      {pendingDelete && (
        <ConfirmDialog
          title={t(lang, 'delete')}
          message={t(lang, 'confirmDeleteLanguage')}
          confirmLabel={t(lang, 'delete')}
          onCancel={() => setPendingDelete(null)}
          onConfirm={() => remove(pendingDelete)}
        />
      )}
    </section>
  )
}


/** Settings tabs (user, 2026-11-30) — one Settings page, split into
 * tabs like LMP's Settings (general, language, languages, theme,
 * widgets, security, sms, email, telegram, ...): content is split by
 * tabs, never compressed. The active tab persists two ways: the URL
 * carries it (?tab=, deep-linkable like LMP) and localStorage keeps
 * it across visits; the hash query wins when both are present. */
type SettingsTab = 'general' | 'security' | 'email' | 'sms' | 'telegram'
  | 'webhooks' | 'social' | 'captcha' | 'widgets' | 'languages'

const SETTINGS_TABS: Array<{ id: SettingsTab; label: TranslationKey }> = [
  { id: 'general', label: 'settingsTabGeneral' },
  { id: 'security', label: 'settingsTabSecurity' },
  { id: 'email', label: 'emailSettings' },
  { id: 'sms', label: 'smsSettings' },
  { id: 'telegram', label: 'telegramSettings' },
  { id: 'webhooks', label: 'webhookSettings' },
  { id: 'social', label: 'socialLoginSettings' },
  { id: 'captcha', label: 'captchaSettings' },
  { id: 'widgets', label: 'widgetSettings' },
  { id: 'languages', label: 'languages' },
]

const SETTINGS_TAB_KEY = 'autods.settings.tab'

function tabFromHash(): SettingsTab | null {
  try {
    const query = new URLSearchParams(window.location.hash.split('?')[1] || '')
    const tab = query.get('tab')
    return SETTINGS_TABS.some((entry) => entry.id === tab) ? (tab as SettingsTab) : null
  } catch {
    return null
  }
}

function initialSettingsTab(): SettingsTab {
  const fromHash = tabFromHash()
  if (fromHash) return fromHash
  try {
    const stored = window.localStorage.getItem(SETTINGS_TAB_KEY)
    if (SETTINGS_TABS.some((entry) => entry.id === stored)) return stored as SettingsTab
  } catch {
    // Storage unavailable — fall through to the default tab.
  }
  return 'general'
}


export function SettingsPage() {
  const { lang, setLang } = useApp()
  const { data, loading, error, retry } = useLiveQuery<{
    site_name: string; default_quota_gb: number; alert_thresholds: string; language: string
  }>('/settings', { site_name: '', default_quota_gb: 0, alert_thresholds: '', language: '' })
  const [siteName, setSiteName] = useState('')
  const [savedSource, setSavedSource] = useState<'mock' | 'api' | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [tab, setTabState] = useState<SettingsTab>(initialSettingsTab)

  function setTab(next: SettingsTab) {
    setTabState(next)
    try {
      window.localStorage.setItem(SETTINGS_TAB_KEY, next)
    } catch {
      // Storage unavailable — the URL still carries the tab.
    }
    window.location.hash = `/settings?tab=${next}`
  }

  // Deep links (?tab=email, ...) switch the tab while the page is
  // open; a plain #/settings keeps the current tab.
  useEffect(() => {
    const onHash = () => {
      const fromHash = tabFromHash()
      if (fromHash) setTabState(fromHash)
    }
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  async function submit() {
    setSavedSource(null)
    setSaveError(null)
    try {
      const result = await apiPost('/settings', { site_name: siteName || data.site_name })
      // In mock mode nothing is persisted on a server; say so honestly.
      setSavedSource(result.source)
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : String(err))
    }
  }

  return (
    <>
      <PageIntro title={t(lang, 'settings')} />
      <div className="col-span-full">
        <div className="settings-tabs" role="tablist" aria-label={t(lang, 'settings')}>
          {SETTINGS_TABS.map((entry) => (
            <button
              key={entry.id}
              type="button"
              role="tab"
              aria-selected={tab === entry.id}
              data-testid={`settings-tab-${entry.id}`}
              className={`settings-tab${tab === entry.id ? ' active' : ''}`}
              onClick={() => setTab(entry.id)}
            >
              {t(lang, entry.label)}
            </button>
          ))}
        </div>
      </div>
      {tab === 'general' && (
        <>
      <div className="col-span-full glass-card chart-card">
        <LoadState loading={loading} error={error} onRetry={retry} />
        {!loading && !error && (
          <form
            data-testid="settings-form"
            onSubmit={(event: FormEvent) => { event.preventDefault(); setConfirmOpen(true) }}
            className="settings-form"
          >
            <div className="form-group">
              <label htmlFor="settings-site-name">{t(lang, 'appName')}</label>
              <input id="settings-site-name" data-testid="settings-site-name"
                value={siteName || data.site_name}
                onChange={(event) => setSiteName(event.target.value)} />
            </div>
            <p className="settings-meta">
              {t(lang, 'usage')}: {data.default_quota_gb} GB · {data.alert_thresholds}
            </p>
            <div className="form-group">
              <label htmlFor="settings-language">{t(lang, 'language')}</label>
              <select id="settings-language" data-testid="settings-language" value={lang}
                onChange={(event) => setLang(event.target.value as 'fa' | 'en')}>
                <option value="fa">فارسی</option>
                <option value="en">English</option>
              </select>
            </div>
            <div className="form-group">
              <span className="form-label">{t(lang, 'themePicker')}</span>
              <ThemePicker />
            </div>
            <button data-testid="settings-save" type="submit" className="btn-primary">{t(lang, 'save')}</button>
          </form>
        )}
        {savedSource && (
          <p data-testid="settings-saved" className="success-message">
            {savedSource === 'mock' ? t(lang, 'savedLocally') : t(lang, 'saved')}
          </p>
        )}
        {saveError && <p data-testid="settings-error" role="alert" className="error-message">{t(lang, 'loadError')}: {saveError}</p>}
      </div>
      <div className="col-span-full">
        <SiteSection lang={lang} />
      </div>
        </>
      )}
      {tab === 'security' && (
        <div className="col-span-full">
          <SecuritySection lang={lang} />
        </div>
      )}
      {tab === 'email' && (
        <div className="col-span-full">
          <EmailSection lang={lang} />
        </div>
      )}
      {tab === 'sms' && (
        <div className="col-span-full">
          <SmsSection lang={lang} />
        </div>
      )}
      {tab === 'telegram' && (
        <div className="col-span-full">
          <TelegramSection lang={lang} />
        </div>
      )}
      {tab === 'webhooks' && (
        <div className="col-span-full">
          <WebhooksSection lang={lang} />
        </div>
      )}
      {tab === 'social' && (
        <div className="col-span-full">
          <SocialLoginSection lang={lang} />
        </div>
      )}
      {tab === 'captcha' && (
        <div className="col-span-full">
          <CaptchaSection lang={lang} />
        </div>
      )}
      {tab === 'widgets' && (
        <div className="col-span-full">
          <WidgetSettingsSection lang={lang} />
        </div>
      )}
      {tab === 'languages' && (
        <div className="col-span-full">
          <LanguagesSection lang={lang} />
        </div>
      )}
      {confirmOpen && (
        <ConfirmDialog
          title={t(lang, 'save')}
          message={t(lang, 'confirmSaveSettings')}
          confirmLabel={t(lang, 'save')}
          onCancel={() => setConfirmOpen(false)}
          onConfirm={() => { setConfirmOpen(false); submit() }}
        />
      )}
    </>
  )
}
