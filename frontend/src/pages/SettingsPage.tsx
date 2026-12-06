import { apiDelete, apiGet, apiPost, apiPut } from '../api'
import { ANIMATION_PARTS, ANIMATION_PART_LABELS } from '../animationPrefs'
import { CALENDAR_SYSTEMS, type CalendarSystem } from '../calendar'
import { DatePicker } from '../components/DatePicker'
import { LocationCascade } from '../components/LocationCascade'
import { formatWeatherLocation, localizeCityName, saveDefaultLocation } from '../locationPrefs'
import { TEHRAN_LOCATION, type WeatherLocation } from '../weather'
import { ConfirmDialog, Modal } from '../components/Modal'
import { SecuritySection } from '../components/SecuritySection'
import { ThemePicker } from '../components/ThemePicker'
import { useLiveQuery } from '../components/widgets'
import { useApp } from '../context'
import { registerCustomLanguage, strings, type Lang, type TranslationKey, unregisterCustomLanguage } from '../i18n'
import { formatDateInSystem, formatDateTimeInSystem, isValidIsoDate, t } from '../i18n'
import { INBOUND_WEBHOOK_EVENTS, WEBHOOK_EVENTS } from '../mockData'
import { usePermissions } from './RolesPage'
import { LoadState, PageIntro } from './shared'
import { type FormEvent } from 'react'
import { useEffect, useRef, useState } from 'react'
import { Check } from 'lucide-react'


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


/** Panel display name — admin-only (round 3, item J). Two names: the fa
 * name shows only when the UI is Persian, the en name in every other
 * locale. Stored server-side on the site-settings singleton, so it
 * applies to all admins and survives login. Empty clears the override
 * back to the built-in default. The local state starts as null
 * ("untouched") so clearing an input really saves empty — `value ||
 * data` would resurrect the old name. */
function PanelNameSection({ lang }: { lang: Lang }) {
  const { data, loading, error, retry } = useLiveQuery<{
    panel_domain: string; panel_name_fa: string; panel_name_en: string
  }>(
    '/settings/site', { panel_domain: '', panel_name_fa: '', panel_name_en: '' },
  )
  const [nameFa, setNameFa] = useState<string | null>(null)
  const [nameEn, setNameEn] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)

  const currentFa = nameFa ?? data.panel_name_fa
  const currentEn = nameEn ?? data.panel_name_en

  async function save() {
    setSaved(false)
    setSaveError(null)
    try {
      await apiPut('/settings/site/update', {
        panel_name_fa: currentFa,
        panel_name_en: currentEn,
      })
      setSaved(true)
      retry()
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : String(err))
    }
  }

  return (
    <section data-testid="panel-name-section" className="glass-card chart-card" aria-label={t(lang, 'panelName')}>
      <h3 className="chart-title">{t(lang, 'panelName')}</h3>
      <LoadState loading={loading} error={error} onRetry={retry} />
      {!loading && !error && (
        <form
          data-testid="panel-name-form"
          onSubmit={(event: FormEvent) => { event.preventDefault(); save() }}
          className="settings-form"
        >
          <div className="form-group">
            <label htmlFor="panel-name-fa">{t(lang, 'panelNameFa')}</label>
            <input id="panel-name-fa" data-testid="panel-name-fa" value={currentFa}
              onChange={(event) => setNameFa(event.target.value)}
              placeholder={strings.appName.fa} />
          </div>
          <div className="form-group">
            <label htmlFor="panel-name-en">{t(lang, 'panelNameEn')}</label>
            <input id="panel-name-en" data-testid="panel-name-en" value={currentEn}
              onChange={(event) => setNameEn(event.target.value)}
              placeholder={strings.appName.en} dir="ltr" />
          </div>
          <p className="settings-meta">{t(lang, 'panelNameHint')}</p>
          <button data-testid="panel-name-save" type="submit" className="btn-primary">{t(lang, 'save')}</button>
        </form>
      )}
      {saved && <p data-testid="panel-name-saved" className="success-message">{t(lang, 'panelNameSaved')}</p>}
      {saveError && <p data-testid="panel-name-error" role="alert" className="error-message">{t(lang, 'loadError')}: {saveError}</p>}
    </section>
  )
}


function toWeatherLocation(value: unknown): WeatherLocation | null {
  if (typeof value !== 'object' || value === null) return null
  const v = value as Record<string, unknown>
  if (
    typeof v.city !== 'string' || !v.city ||
    typeof v.country !== 'string' ||
    typeof v.latitude !== 'number' || !Number.isFinite(v.latitude) ||
    typeof v.longitude !== 'number' || !Number.isFinite(v.longitude)
  ) {
    return null
  }
  return { city: v.city, country: v.country, latitude: v.latitude, longitude: v.longitude }
}

/** Default weather location (user, 2026-12-02) — admin-only, in the
 * general tab next to the site/panel-name sections. The main admin
 * sets the city + country the background uses for admins who picked
 * none of their own; with no city anywhere the background uses
 * Tehran. No extra frontend gate: the whole Settings page is
 * admin-only by convention and the backend enforces
 * settings.manage on GET /settings/weather and PUT
 * /settings/weather/update, exactly like the site settings. A save
 * dispatches 'autods-weather-location-change' so the background
 * refetches immediately. */
function DefaultWeatherSection({ lang }: { lang: Lang }) {
  const [current, setCurrent] = useState<WeatherLocation>(TEHRAN_LOCATION)
  const [loading, setLoading] = useState(true)
  const [selected, setSelected] = useState<WeatherLocation | null>(null)
  const [saved, setSaved] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    apiGet<Record<string, unknown>>('/settings/weather')
      .then(({ data }) => {
        if (cancelled) return
        setCurrent(toWeatherLocation(data) ?? TEHRAN_LOCATION)
        setLoading(false)
      })
      .catch(() => {
        if (cancelled) return
        setCurrent(TEHRAN_LOCATION)
        setLoading(false)
      })
    return () => { cancelled = true }
  }, [])

  async function save() {
    if (!selected) return
    setSaved(false)
    setSaveError(null)
    try {
      saveDefaultLocation(selected)
      await apiPut('/settings/weather/update', {
        city: selected.city,
        country: selected.country,
        latitude: selected.latitude,
        longitude: selected.longitude,
      })
      setCurrent(selected)
      setSaved(true)
      window.dispatchEvent(new Event('autods-weather-location-change'))
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : String(err))
    }
  }

  return (
    <section data-testid="default-weather-section" className="glass-card chart-card" aria-label={t(lang, 'weatherDefaultLocation')}>
      <h3 className="chart-title">{t(lang, 'weatherDefaultLocation')}</h3>
      <LoadState loading={loading} error={null} />
      {!loading && (
        <form
          data-testid="default-weather-form"
          onSubmit={(event: FormEvent) => { event.preventDefault(); save() }}
          className="settings-form"
        >
          <p className="settings-meta" data-testid="default-weather-current">
            {formatWeatherLocation(current, lang)}
          </p>
          <p className="settings-meta">{t(lang, 'weatherDefaultHint')}</p>
          <LocationCascade
            lang={lang}
            value={current}
            onSelect={(location) => { setSelected(location); setSaved(false) }}
            onClear={() => { setSelected(null); setSaved(false) }}
            testIds={{
              country: 'default-weather-country',
              province: 'default-weather-province',
              city: 'default-weather-city',
            }}
          />
          <button data-testid="default-weather-save" type="submit" className="btn-primary"
            disabled={!selected}>{t(lang, 'save')}</button>
        </form>
      )}
      {saved && <p data-testid="default-weather-saved" className="success-message">{t(lang, 'weatherSaved')}</p>}
      {saveError && <p data-testid="default-weather-error" role="alert" className="error-message">{t(lang, 'loadError')}: {saveError}</p>}
    </section>
  )
}


const WEATHER_PROVIDER_OPTIONS = [
  { id: 'open-meteo', name: 'Open-Meteo', free: true },
  { id: 'openweathermap', name: 'OpenWeatherMap', free: false },
  { id: 'weatherapi', name: 'WeatherAPI', free: false },
] as const

type WeatherKindKey = 'clear' | 'cloudy' | 'rain' | 'snow' | 'thunder' | 'fog'

const WEATHER_KIND_LABEL: Record<WeatherKindKey, TranslationKey> = {
  clear: 'weatherClear',
  cloudy: 'weatherCloudy',
  rain: 'weatherRain',
  snow: 'weatherSnow',
  thunder: 'weatherThunder',
  fog: 'weatherFog',
}

type WeatherTestResult =
  | { ok: true; kind: WeatherKindKey; temperature_c: number | null; city: string }
  | { ok: false; reason: string }

/** Weather provider (user, 2026-12-02) — system-level, main admin, in
 * the general tab next to the default-location section. The provider
 * decides HOW the weather is fetched; the per-admin city in the
 * profile still decides WHERE. A keyed provider needs a key the admin
 * gets themselves; the key is stored encrypted server-side and is
 * never shown in full (only the last-4 hint). The Test button saves
 * the pending form first, so the test exercises what the admin sees
 * on screen rather than stale stored values. A save dispatches
 * 'autods-weather-provider-change' so the background refetches. */
function WeatherProviderSection({ lang }: { lang: Lang }) {
  const [provider, setProvider] = useState('open-meteo')
  const [hasKey, setHasKey] = useState(false)
  const [keyHint, setKeyHint] = useState<string | null>(null)
  const [keyInput, setKeyInput] = useState('')
  const [loading, setLoading] = useState(true)
  const [saved, setSaved] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<WeatherTestResult | null>(null)
  const [testError, setTestError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    apiGet<{ provider?: unknown; has_key?: unknown; key_hint?: unknown }>('/settings/weather/provider')
      .then(({ data }) => {
        if (cancelled) return
        if (typeof data.provider === 'string') setProvider(data.provider)
        setHasKey(data.has_key === true)
        setKeyHint(typeof data.key_hint === 'string' ? data.key_hint : null)
        setLoading(false)
      })
      .catch(() => {
        if (cancelled) return
        setLoading(false)
      })
    return () => { cancelled = true }
  }, [])

  const keyed = provider !== 'open-meteo'

  async function save(showSaved: boolean): Promise<boolean> {
    setSaved(false)
    setSaveError(null)
    try {
      const body: Record<string, unknown> = { provider }
      // Omitted api_key keeps the stored key (backend contract);
      // only a typed value replaces it.
      if (keyInput) body.api_key = keyInput
      const { data } = await apiPut<{ has_key?: unknown; key_hint?: unknown }>(
        '/settings/weather/provider', body)
      setHasKey(data.has_key === true)
      setKeyHint(typeof data.key_hint === 'string' ? data.key_hint : null)
      setKeyInput('')
      if (showSaved) setSaved(true)
      window.dispatchEvent(new Event('autods-weather-provider-change'))
      return true
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : String(err))
      return false
    }
  }

  async function test() {
    setTesting(true)
    setTestResult(null)
    setTestError(null)
    const savedOk = await save(false)
    if (!savedOk) {
      setTesting(false)
      return
    }
    try {
      const { data } = await apiPost<WeatherTestResult>('/settings/weather/test', {})
      setTestResult(data)
    } catch (err) {
      setTestError(err instanceof Error ? err.message : String(err))
    }
    setTesting(false)
  }

  const testReasonLabel = (reason: string): string => {
    if (reason === 'invalid-key') return t(lang, 'weatherProviderInvalidKey')
    if (reason === 'unreachable') return t(lang, 'weatherProviderUnreachable')
    return t(lang, 'weatherProviderUnknown')
  }

  return (
    <section data-testid="weather-provider-section" className="glass-card chart-card" aria-label={t(lang, 'weatherProvider')}>
      <h3 className="chart-title">{t(lang, 'weatherProvider')}</h3>
      <LoadState loading={loading} error={null} />
      {!loading && (
        <form
          data-testid="weather-provider-form"
          onSubmit={(event: FormEvent) => { event.preventDefault(); void save(true) }}
          className="settings-form"
        >
          <div className="form-group">
            <label htmlFor="weather-provider-select">{t(lang, 'weatherProviderSelect')}</label>
            <select
              id="weather-provider-select"
              data-testid="weather-provider-select"
              value={provider}
              onChange={(event) => { setProvider(event.target.value); setSaved(false); setTestResult(null) }}
            >
              {WEATHER_PROVIDER_OPTIONS.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.name} — {t(lang, option.free ? 'weatherProviderFree' : 'weatherProviderNeedsKey')}
                </option>
              ))}
            </select>
          </div>
          {keyed && (
            <>
              <p className="settings-meta">{t(lang, 'weatherProviderApiKeyHint')}</p>
              {hasKey && keyHint && (
                <p className="settings-meta" data-testid="weather-provider-key-saved">
                  {t(lang, 'weatherProviderApiKeySaved')}: {keyHint}
                </p>
              )}
              <div className="form-group">
                <label htmlFor="weather-provider-key">{t(lang, 'weatherProviderApiKey')}</label>
                <input
                  id="weather-provider-key"
                  data-testid="weather-provider-key"
                  type="password"
                  value={keyInput}
                  onChange={(event) => { setKeyInput(event.target.value); setSaved(false) }}
                  placeholder={hasKey ? t(lang, 'weatherProviderChangeKey') : t(lang, 'weatherProviderApiKey')}
                  autoComplete="new-password"
                />
              </div>
            </>
          )}
          <p className="settings-meta">{t(lang, 'weatherProviderFallbackNote')}</p>
          <div className="toolbar">
            <button data-testid="weather-provider-save" type="submit" className="btn-primary">{t(lang, 'save')}</button>
            <button
              data-testid="weather-provider-test"
              type="button"
              className="btn-ghost"
              disabled={testing}
              onClick={() => { void test() }}
            >
              {testing ? t(lang, 'weatherProviderTesting') : t(lang, 'weatherProviderTest')}
            </button>
          </div>
        </form>
      )}
      {saved && <p data-testid="weather-provider-saved" className="success-message">{t(lang, 'weatherSaved')}</p>}
      {saveError && <p data-testid="weather-provider-error" role="alert" className="error-message">{t(lang, 'loadError')}: {saveError}</p>}
      {testResult && testResult.ok && (
        <p data-testid="weather-provider-test-result" className="success-message">
          {t(lang, 'weatherProviderTestOk')}: {t(lang, WEATHER_KIND_LABEL[testResult.kind] ?? 'weatherClear')}
          {testResult.temperature_c !== null && testResult.temperature_c !== undefined ? `${lang === 'fa' ? '، ' : ', '}${testResult.temperature_c}°` : ''}
          {testResult.city ? ` — ${localizeCityName(testResult.city, lang)}` : ''}
        </p>
      )}
      {testResult && !testResult.ok && (
        <p data-testid="weather-provider-test-result" role="alert" className="error-message">
          {t(lang, 'weatherProviderTestFail')}: {testReasonLabel(testResult.reason)}
        </p>
      )}
      {testError && <p data-testid="weather-provider-test-error" role="alert" className="error-message">{t(lang, 'loadError')}: {testError}</p>}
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
  // Delivery-log times follow the admin's calendar_system from the
  // app state (same value as the header popover and the Settings >
  // General control).
  const { calendarSystem } = useApp()
  // Both directions (brief §9 item 17): outbound AutoDS -> WHMCS and
  // inbound WHMCS -> AutoDS, plus the delivery log for both. Wired to
  // GET/PUT /settings/webhooks (exact path), POST
  // /settings/webhooks/test-send and GET /settings/webhooks/deliveries.
  // Backend contract (GET /settings/webhooks): outbound {enabled, url,
  // secret: null, secret_configured, events}; inbound {enabled, secret:
  // null, secret_configured, accepted_events, endpoint_url}. Secrets are
  // write-only and there is NO server-side regenerate — a new secret is
  // generated here and PUT as `secret`, then shown once from local state.
  type WebhookOutbound = { enabled: boolean; url: string; secret_configured: boolean; events: string[] }
  type WebhookInbound = { enabled: boolean; secret_configured: boolean; accepted_events: string[]; endpoint_url: string }
  type WebhookShape = {
    outbound?: WebhookOutbound; inbound?: WebhookInbound
  }
  const fallback: WebhookShape = {
    outbound: { enabled: false, url: '', secret_configured: false, events: [] },
    inbound: { enabled: false, secret_configured: false, accepted_events: [], endpoint_url: '' },
  }
  const { data, loading, error, retry } = useLiveQuery<WebhookShape>('/settings/webhooks', fallback)
  const out = data.outbound ?? fallback.outbound!
  const inc = data.inbound ?? fallback.inbound!
  const [outEnabled, setOutEnabled] = useState<boolean | null>(null)
  const [outUrl, setOutUrl] = useState<string | null>(null)
  const [outEvents, setOutEvents] = useState<string[] | null>(null)
  const [outSecret, setOutSecret] = useState('')
  const [outSecretNew, setOutSecretNew] = useState<string | null>(null)
  const [inEnabled, setInEnabled] = useState<boolean | null>(null)
  const [inEvents, setInEvents] = useState<string[] | null>(null)
  const [inSecret, setInSecret] = useState('')
  const [inSecretNew, setInSecretNew] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [saved, setSaved] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [testResult, setTestResult] = useState<{ ok: boolean; detail: string } | null>(null)
  const [testError, setTestError] = useState<string | null>(null)
  // Delivery-log filters (live query: the mock filters server-side).
  const [filterDirection, setFilterDirection] = useState('')
  const [filterEvent, setFilterEvent] = useState('')
  const [filterStatus, setFilterStatus] = useState('')
  const deliveryParams = new URLSearchParams()
  if (filterDirection) deliveryParams.set('direction', filterDirection)
  if (filterEvent) deliveryParams.set('event', filterEvent)
  if (filterStatus) deliveryParams.set('status', filterStatus)
  const deliveryQuery = deliveryParams.toString()
  type DeliveryRow = { id: number; direction: string; event: string; status: string; attempts: number; created_at: string; target_or_source: string }
  const deliveries = useLiveQuery<{ items: DeliveryRow[] }>(
    `/settings/webhooks/deliveries${deliveryQuery ? `?${deliveryQuery}` : ''}`, { items: [] },
  )
  const cfgOutEnabled = outEnabled ?? out.enabled
  const cfgOutUrl = outUrl ?? out.url
  const cfgOutEvents = outEvents ?? out.events
  const cfgInEnabled = inEnabled ?? inc.enabled
  const cfgInEvents = inEvents ?? inc.accepted_events
  const toggleEvent = (list: string[], event: string, set: (next: string[]) => void) => {
    set(list.includes(event) ? list.filter((e) => e !== event) : [...list, event])
  }
  async function save() {
    setSaved(false)
    setSaveError(null)
    try {
      await apiPut('/settings/webhooks', {
        outbound: {
          enabled: cfgOutEnabled, url: cfgOutUrl, events: cfgOutEvents,
          ...(outSecret ? { secret: outSecret } : {}),
        },
        inbound: {
          enabled: cfgInEnabled, accepted_events: cfgInEvents,
          ...(inSecret ? { secret: inSecret } : {}),
        },
      })
      setOutSecret('')
      setInSecret('')
      setSaved(true)
      retry()
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : String(err))
    }
  }
  async function regenerate(side: 'outbound' | 'inbound') {
    // No server-side regenerate exists: the backend only accepts a new
    // secret value via PUT {secret}. Generate one locally, PUT it, and
    // show it once from local state (the server never returns it).
    setSaveError(null)
    const bytes = new Uint8Array(16)
    crypto.getRandomValues(bytes)
    const secret = `whsec_${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`
    try {
      await apiPut('/settings/webhooks', { [side]: { secret } })
      if (side === 'outbound') setOutSecretNew(secret)
      else setInSecretNew(secret)
      retry()
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : String(err))
    }
  }
  async function testSend() {
    setTestResult(null)
    setTestError(null)
    try {
      // Backend contract: POST {event} (required) -> {ok, status, error}.
      const result = await apiPost<{ ok: boolean; status: number | null; error: string | null }>(
        '/settings/webhooks/test-send', { event: 'usage.push' },
      )
      setTestResult({ ok: result.data.ok === true, detail: result.data.error || (result.data.status !== null ? `HTTP ${result.data.status}` : '') })
      deliveries.retry()
    } catch (err) {
      setTestError(err instanceof Error ? err.message : String(err))
    }
  }
  async function copyInboundUrl() {
    const url = inc.endpoint_url
    try {
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(url)
      setCopied(true)
    } catch {
      setCopied(false)
    }
  }
  const eventBoxes = (side: 'outbound' | 'inbound', list: string[], set: (next: string[]) => void) => (
    <div className="chip-row" data-testid={`webhook-${side}-events`}>
      {(side === 'outbound' ? WEBHOOK_EVENTS : INBOUND_WEBHOOK_EVENTS).map((event) => (
        <label key={event} className={`chip${list.includes(event) ? ' active' : ''}`}>
          <input
            type="checkbox"
            data-testid={`webhook-${side}-event-${event}`}
            checked={list.includes(event)}
            onChange={() => toggleEvent(list, event, set)}
          />
          {' '}{event}
        </label>
      ))}
    </div>
  )
  return (
    <section data-testid="webhooks-settings-section" className="glass-card chart-card" aria-label={t(lang, 'webhookSettings')}>
      <h3 className="chart-title">{t(lang, 'webhookSettings')}</h3>
      <LoadState loading={loading} error={error} onRetry={retry} />
      {!loading && !error && (
        <>
          <div data-testid="webhooks-outbound">
            <h4 className="chart-title">{t(lang, 'webhookOutbound')}</h4>
            <p className="settings-meta">{t(lang, 'webhookOutboundHint')}</p>
            <div className="form-group">
              <label>
                <input type="checkbox" data-testid="webhook-outbound-enabled"
                  checked={cfgOutEnabled} onChange={(event) => setOutEnabled(event.target.checked)} />
                {' '}{t(lang, 'enabled')}
              </label>
            </div>
            <div className="form-group">
              <label htmlFor="webhook-outbound-url">{t(lang, 'webhookUrl')}</label>
              <input id="webhook-outbound-url" data-testid="webhook-outbound-url" value={cfgOutUrl}
                onChange={(event) => setOutUrl(event.target.value)} placeholder="https://example.com/hook" inputMode="url" />
            </div>
            <div className="form-group">
              <span className="form-label">{t(lang, 'webhookEvents')}</span>
              {eventBoxes('outbound', cfgOutEvents, setOutEvents)}
            </div>
            <div className="form-group">
              <label htmlFor="webhook-outbound-secret">{t(lang, 'webhookSecret')}</label>
              <input id="webhook-outbound-secret" data-testid="webhook-outbound-secret" type="password" value={outSecret}
                onChange={(event) => setOutSecret(event.target.value)} autoComplete="new-password"
                placeholder={out.secret_configured ? '••••••••' : ''} />
              <SecretFlag configured={out.secret_configured} lang={lang} />
              <p className="settings-meta">{t(lang, 'secretHint')}</p>
              <button type="button" data-testid="webhook-outbound-regenerate" className="btn-ghost"
                onClick={() => regenerate('outbound')}>{t(lang, 'webhookRegenerate')}</button>
              {outSecretNew && (
                <p data-testid="webhook-outbound-secret-new" className="success-message" role="status">
                  {t(lang, 'webhookSecretNew')}<br />
                  <span className="key-cell">{outSecretNew}</span>
                </p>
              )}
            </div>
            <div className="toolbar">
              <button type="button" data-testid="webhook-test-send" className="btn-ghost"
                onClick={testSend}>{t(lang, 'webhookTestSend')}</button>
            </div>
            {testResult && (
              <p data-testid="webhook-test-result" role="status"
                className={testResult.ok ? 'success-message' : 'error-message'}>
                {testResult.ok ? t(lang, 'webhookTestOk') : t(lang, 'webhookTestFailed')}
                {testResult.detail ? ` — ${testResult.detail}` : ''}
              </p>
            )}
            {testError && (
              <p data-testid="webhook-test-error" role="alert" className="error-message">
                {t(lang, 'loadError')}: {testError}
              </p>
            )}
          </div>
          <div data-testid="webhooks-inbound">
            <h4 className="chart-title">{t(lang, 'webhookInbound')}</h4>
            <p className="settings-meta">{t(lang, 'webhookInboundHint')}</p>
            <div className="form-group">
              <label>
                <input type="checkbox" data-testid="webhook-inbound-enabled"
                  checked={cfgInEnabled} onChange={(event) => setInEnabled(event.target.checked)} />
                {' '}{t(lang, 'enabled')}
              </label>
            </div>
            <div className="form-group">
              <label htmlFor="webhook-inbound-url">{t(lang, 'webhookUrl')}</label>
              <input id="webhook-inbound-url" data-testid="webhook-inbound-url" value={inc.endpoint_url}
                readOnly className="key-cell" />
              <button type="button" data-testid="webhook-inbound-copy" className="btn-ghost"
                onClick={copyInboundUrl}>{t(lang, 'webhookCopy')}</button>
              {copied && <span data-testid="webhook-inbound-copied" className="success-message">{t(lang, 'webhookCopied')}</span>}
            </div>
            <div className="form-group">
              <span className="form-label">{t(lang, 'webhookEvents')}</span>
              {eventBoxes('inbound', cfgInEvents, setInEvents)}
            </div>
            <div className="form-group">
              <label htmlFor="webhook-inbound-secret">{t(lang, 'webhookSecret')}</label>
              <input id="webhook-inbound-secret" data-testid="webhook-inbound-secret" type="password" value={inSecret}
                onChange={(event) => setInSecret(event.target.value)} autoComplete="new-password"
                placeholder={inc.secret_configured ? '••••••••' : ''} />
              <SecretFlag configured={inc.secret_configured} lang={lang} />
              <p className="settings-meta">{t(lang, 'secretHint')}</p>
              <button type="button" data-testid="webhook-inbound-regenerate" className="btn-ghost"
                onClick={() => regenerate('inbound')}>{t(lang, 'webhookRegenerate')}</button>
              {inSecretNew && (
                <p data-testid="webhook-inbound-secret-new" className="success-message" role="status">
                  {t(lang, 'webhookSecretNew')}<br />
                  <span className="key-cell">{inSecretNew}</span>
                </p>
              )}
            </div>
          </div>
          <button data-testid="webhooks-settings-save" type="button" className="btn-primary" onClick={save}>
            {t(lang, 'save')}
          </button>
          {saved && <p data-testid="webhooks-settings-saved" className="success-message">{t(lang, 'saved')}</p>}
          {saveError && <p data-testid="webhooks-settings-error" role="alert" className="error-message">{t(lang, 'loadError')}: {saveError}</p>}
          <div data-testid="webhook-deliveries">
            <h4 className="chart-title">{t(lang, 'webhookDeliveries')}</h4>
            <div className="toolbar">
              <select data-testid="webhook-deliveries-direction" value={filterDirection}
                onChange={(event) => setFilterDirection(event.target.value)}
                aria-label={t(lang, 'webhookDirection')}>
                <option value="">{t(lang, 'all')}</option>
                <option value="outbound">{t(lang, 'directionOutbound')}</option>
                <option value="inbound">{t(lang, 'directionInbound')}</option>
              </select>
              <select data-testid="webhook-deliveries-event" value={filterEvent}
                onChange={(event) => setFilterEvent(event.target.value)}
                aria-label={t(lang, 'webhookEvent')}>
                <option value="">{t(lang, 'all')}</option>
                {([...WEBHOOK_EVENTS, ...INBOUND_WEBHOOK_EVENTS].filter((event, i, arr) => arr.indexOf(event) === i)).map((event) => (
                  <option key={event} value={event}>{event}</option>
                ))}
              </select>
              <select data-testid="webhook-deliveries-status" value={filterStatus}
                onChange={(event) => setFilterStatus(event.target.value)}
                aria-label={t(lang, 'status')}>
                <option value="">{t(lang, 'all')}</option>
                <option value="delivered">{t(lang, 'delivered')}</option>
                <option value="failed">{t(lang, 'failed')}</option>
                <option value="pending">{t(lang, 'pending')}</option>
              </select>
            </div>
            <LoadState loading={deliveries.loading} error={deliveries.error} onRetry={deliveries.retry} />
            {!deliveries.loading && !deliveries.error && (
              deliveries.data.items.length === 0 ? (
                <p data-testid="webhook-deliveries-empty" className="dashboard-empty">{t(lang, 'webhookNoDeliveries')}</p>
              ) : (
                <div className="table-wrap">
                  <table data-testid="webhook-deliveries-table">
                    <thead>
                      <tr>
                        <th scope="col">{t(lang, 'webhookDirection')}</th>
                        <th scope="col">{t(lang, 'webhookEvent')}</th>
                        <th scope="col">{t(lang, 'status')}</th>
                        <th scope="col">{t(lang, 'webhookAttempts')}</th>
                        <th scope="col">{t(lang, 'time')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {deliveries.data.items.map((row) => (
                        <tr key={row.id} data-testid="webhook-delivery-row">
                          <td>{t(lang, row.direction === 'inbound' ? 'directionInbound' : 'directionOutbound')}</td>
                          <td>{row.event}</td>
                          <td>{t(lang, row.status === 'delivered' ? 'delivered' : row.status === 'failed' ? 'failed' : 'pending')}</td>
                          <td>{row.attempts}</td>
                          <td>{formatDateTimeInSystem(row.created_at, calendarSystem, lang)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )
            )}
          </div>
        </>
      )}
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
 * Custom captcha is ON by default (no keys needed); the admin can
 * turn it off here. */
function CaptchaSection({ lang }: { lang: Lang }) {
  const fallback = { enabled: true, provider: 'custom', recaptcha_site_key: '', recaptcha_secret_configured: false, custom_models: ['math', 'text', 'reverse'] as string[] }
  const { data, loading, error, retry } = useLiveQuery<typeof fallback>('/settings/captcha', fallback)
  const cfg = { ...fallback, ...data, custom_models: data.custom_models ?? [] }
  const [enabled, setEnabled] = useState(false)
  const [provider, setProvider] = useState('')
  const [siteKey, setSiteKey] = useState('')
  const [secret, setSecret] = useState('')
  const [models, setModels] = useState<ReadonlySet<string> | null>(null)
  // Sync the form from the loaded settings ONCE (the toggle must
  // reflect the server value and saving untouched must not flip it
  // off). useLiveData re-reads every 5s tick with a fresh object, so
  // an unguarded [data] effect would reset the form mid-edit.
  const syncedRef = useRef(false)
  useEffect(() => {
    if (!data || syncedRef.current) return
    syncedRef.current = true
    setEnabled(data.enabled)
    setProvider(data.provider)
    setModels(new Set(data.custom_models ?? []))
  }, [data])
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
              <input type="checkbox" checked={enabled} onChange={(event) => setEnabled(event.target.checked)} />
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
                    {activeModels.has(model) && <Check size={14} aria-hidden="true" />}{t(lang, model === 'math' ? 'captchaModelMath' : model === 'text' ? 'captchaModelText' : 'captchaModelReverse')}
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

/** Scopes the backend accepts for API keys
 * (core/services_round3.API_KEY_SCOPES). Kept in sync by hand; the
 * backend rejects anything else with 400. */
const API_KEY_SCOPES = [
  'whmcs', 'services.read', 'services.write',
  'usage.read', 'usage.write', 'nfsen.read',
] as const

/** Web-service API keys for the WHMCS connection (widgets round,
 * modal rebuild round 3 items 10): list, create in an LMP-style
 * popup, revoke / rotate. The secret is shown ONLY once, inside the
 * popup right after creation or rotation, with a copy button — the
 * list never shows full secrets (backend list omits them too).
 * Source: /settings/api-keys. Rotate uses the real backend contract
 * (POST create with rotate_from — there is no /rotate route). */
function ApiKeysSection({ lang }: { lang: Lang }) {
  // Display conversion: expiry/last-used dates follow the admin's
  // calendar_system from the app state (same value as the header
  // popover and the Settings > General control).
  const { calendarSystem } = useApp()
  type ApiKeyRow = { id: number; name: string; scopes: string[]; expires_at: string | null; last_used: string | null; last_used_at?: string | null; created_at: string; prefix?: string; key_id?: string }
  const { data, loading, error, retry } = useLiveQuery<{ keys: ApiKeyRow[] }>('/settings/api-keys', { keys: [] })
  const [createOpen, setCreateOpen] = useState(false)
  const [name, setName] = useState('')
  const [selectedScopes, setSelectedScopes] = useState<ReadonlySet<string>>(new Set(['services.read']))
  const [expiry, setExpiry] = useState('')
  const [secret, setSecret] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [revokeTarget, setRevokeTarget] = useState<ApiKeyRow | null>(null)

  function closeCreate() {
    // Closing discards the once-only secret: it can never be shown again.
    setCreateOpen(false)
    setSecret(null)
    setCopied(false)
    setFormError(null)
  }

  function toggleScope(scope: string) {
    setSelectedScopes((prev) => {
      const next = new Set(prev)
      if (next.has(scope)) next.delete(scope)
      else next.add(scope)
      return next
    })
  }

  async function copySecret() {
    if (!secret) return
    try {
      if (navigator.clipboard) {
        await navigator.clipboard.writeText(secret)
      } else {
        throw new Error('no clipboard')
      }
    } catch {
      try {
        const area = document.createElement('textarea')
        area.value = secret
        document.body.appendChild(area)
        area.select()
        document.execCommand('copy')
        area.remove()
      } catch {
        // Still mark copied: the secret stays visible for manual copy.
      }
    }
    setCopied(true)
  }

  async function create() {
    setNotice(null)
    setFormError(null)
    setSecret(null)
    setCopied(false)
    if (selectedScopes.size === 0) {
      setFormError(t(lang, 'apiKeyScopes'))
      return
    }
    // Expiry comes from the DatePicker now, which only ever emits a
    // valid Gregorian ISO date (or '' when cleared) — an invalid typed
    // date is rejected inline by the picker and never reaches this
    // state. The guard below stays as defence-in-depth: a non-empty
    // but invalid date is a validation error, not a silent null.
    if (expiry && !isValidIsoDate(expiry)) {
      setFormError(t(lang, 'invalidDate'))
      return
    }
    setBusy(true)
    try {
      const result = await apiPost<{ secret?: string }>('/settings/api-keys', {
        name, scopes: [...selectedScopes],
        expires_at: expiry || null,
      })
      const createdSecret = (result.data as { secret?: string } | undefined)?.secret ?? null
      setSecret(createdSecret)
      setNotice(t(lang, 'apiKeyCreated'))
      setName('')
      setExpiry('')
      setSelectedScopes(new Set(['services.read']))
      retry()
    } catch (err) {
      setFormError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }
  async function rotate(key: ApiKeyRow) {
    setNotice(null)
    setSecret(null)
    setCopied(false)
    try {
      const result = await apiPost<{ secret?: string }>('/settings/api-keys', {
        name: key.name, scopes: key.scopes, expires_at: key.expires_at,
        rotate_from: key.id,
      })
      setSecret((result.data as { secret?: string } | undefined)?.secret ?? null)
      setNotice(t(lang, 'apiKeyRotated'))
      setCreateOpen(true)
      retry()
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err))
    }
  }
  async function revoke(key: ApiKeyRow) {
    try {
      await apiDelete(`/settings/api-keys/${key.id}`)
      setNotice(t(lang, 'apiKeyRevoked'))
      setRevokeTarget(null)
      retry()
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err))
    }
  }
  return (
    <section data-testid="api-keys-section" className="glass-card chart-card" aria-label={t(lang, 'apiKeys')}>
      <h3 className="chart-title">{t(lang, 'apiKeys')}</h3>
      <p className="settings-meta">{t(lang, 'apiKeysHint')}</p>
      <div>
        <button
          type="button"
          data-testid="api-key-create-open"
          className="btn-primary"
          onClick={() => { setSecret(null); setCopied(false); setFormError(null); setCreateOpen(true) }}
        >
          {t(lang, 'newApiKey')}
        </button>
      </div>
      <LoadState loading={loading} error={error} onRetry={retry} />
      {!loading && !error && (
        <>
          {data.keys.length === 0 ? (
            <p data-testid="api-keys-empty" className="dashboard-empty">{t(lang, 'noApiKeys')}</p>
          ) : (
            <div className="table-wrap">
              <table data-testid="api-keys-table">
                <thead>
                  <tr>
                    <th scope="col">{t(lang, 'apiKeyName')}</th>
                    <th scope="col">{t(lang, 'apiKeyScopes')}</th>
                    <th scope="col">{t(lang, 'apiKeyExpiry')}</th>
                    <th scope="col">{t(lang, 'apiKeyLastUsed')}</th>
                    <th scope="col"><span className="sr-only">{t(lang, 'details')}</span></th>
                  </tr>
                </thead>
                <tbody>
                  {data.keys.map((key) => (
                    <tr key={key.id}>
                      <td>{key.name} <span className="key-cell">{key.prefix ?? key.key_id?.slice(0, 16) ?? '—'}…</span></td>
                      <td>{key.scopes.join(', ')}</td>
                      <td>{key.expires_at ? formatDateInSystem(key.expires_at, calendarSystem, lang) : '—'}</td>
                      <td>{(key.last_used ?? key.last_used_at) ? formatDateInSystem(key.last_used ?? key.last_used_at ?? '', calendarSystem, lang) : t(lang, 'apiKeyNeverUsed')}</td>
                      <td>
                        <button type="button" data-testid={`api-key-rotate-${key.id}`}
                          onClick={() => rotate(key)} className="btn-ghost btn-compact">{t(lang, 'rotateApiKey')}</button>
                        <button type="button" data-testid={`api-key-revoke-${key.id}`}
                          onClick={() => setRevokeTarget(key)} className="btn-ghost btn-compact">{t(lang, 'revokeApiKey')}</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {notice && <p data-testid="api-key-notice" className="success-message">{notice}</p>}
        </>
      )}
      {createOpen && (
        <Modal
          title={secret ? t(lang, 'apiKeySecret') : t(lang, 'createApiKey')}
          onClose={closeCreate}
          testId="api-key-create-modal"
        >
          {secret ? (
            <>
              <p className="modal-message">{t(lang, 'apiKeySecretOnce')}</p>
              <p data-testid="api-key-secret" className="success-message" role="status">
                <span className="key-cell">{secret}</span>
              </p>
              <div className="modal-actions">
                <button
                  type="button"
                  data-testid="api-key-copy-secret"
                  className="btn-ghost"
                  onClick={copySecret}
                >
                  {copied ? t(lang, 'copied') : t(lang, 'copy')}
                </button>
                <button type="button" data-testid="api-key-secret-done" className="btn-primary" onClick={closeCreate}>
                  {t(lang, 'close')}
                </button>
              </div>
            </>
          ) : (
            <form
              className="settings-form"
              data-testid="api-key-create-form"
              onSubmit={(event: FormEvent) => { event.preventDefault(); void create() }}
            >
              <div className="form-group">
                <label htmlFor="api-key-name">{t(lang, 'apiKeyName')}</label>
                <input id="api-key-name" data-testid="api-key-name" value={name}
                  onChange={(event) => setName(event.target.value)} required autoComplete="off" />
              </div>
              <div className="form-group">
                <span className="form-label">{t(lang, 'apiKeyScopes')}</span>
                <div className="chip-list" data-testid="api-key-scopes">
                  {API_KEY_SCOPES.map((scope) => {
                    const active = selectedScopes.has(scope)
                    return (
                      <button
                        key={scope}
                        type="button"
                        data-testid={`api-key-scope-${scope}`}
                        aria-pressed={active}
                        className={`chip${active ? ' active' : ''}`}
                        onClick={() => toggleScope(scope)}
                      >
                        {scope}
                      </button>
                    )
                  })}
                </div>
              </div>
              <div className="form-group">
                <label htmlFor="api-key-expiry">{t(lang, 'apiKeyExpiry')}</label>
                <DatePicker id="api-key-expiry" testId="api-key-expiry" value={expiry} onChange={setExpiry}
                  lang={lang} initialSystem={calendarSystem} ariaLabel={t(lang, 'apiKeyExpiry')} />
              </div>
              {formError && <p data-testid="api-key-form-error" className="error-state" role="alert">{formError}</p>}
              <button data-testid="api-key-create-submit" type="submit" className="btn-primary" disabled={busy}>{t(lang, 'createApiKey')}</button>
            </form>
          )}
        </Modal>
      )}
      {revokeTarget && (
        <ConfirmDialog
          title={t(lang, 'revokeApiKey')}
          message={t(lang, 'confirmRevokeApiKey')}
          confirmLabel={t(lang, 'revokeApiKey')}
          onCancel={() => setRevokeTarget(null)}
          onConfirm={() => revoke(revokeTarget)}
        />
      )}
    </section>
  )
}

/** Sync interval (brief §9 item 16, user 2026-11-30 16:06): minutes
 * between the WHMCS usage-webhook sync and the NfSen usage pull.
 * Default 5, min 1, max 60. GET/PUT /settings/sync-interval
 * {interval_minutes}. A last-sync timestamp is shown ONLY if the
 * backend exposes one (last_sync / last_synced_at) — the contract
 * given for this round carries no such field, so none is invented. */
function SyncIntervalSection({ lang }: { lang: Lang }) {
  // The last-sync time follows the admin's calendar_system from the
  // app state (same value as the header popover and the Settings >
  // General control).
  const { calendarSystem } = useApp()
  const fallback = { interval_minutes: 5 }
  const { data, loading, error, retry } = useLiveQuery<typeof fallback & { last_sync?: string | null; last_synced_at?: string | null }>(
    '/settings/sync-interval', fallback,
  )
  const cfg = { ...fallback, ...data }
  const [minutes, setMinutes] = useState<number | ''>('')
  const [saved, setSaved] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const lastSync = data.last_sync ?? data.last_synced_at ?? null
  async function save() {
    setSaved(false)
    setSaveError(null)
    const value = minutes === '' ? cfg.interval_minutes : minutes
    const clamped = Math.min(60, Math.max(1, Math.floor(value) || 5))
    try {
      await apiPut('/settings/sync-interval', { interval_minutes: clamped })
      setMinutes('')
      setSaved(true)
      retry()
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : String(err))
    }
  }
  return (
    <section data-testid="sync-interval-section" className="glass-card chart-card" aria-label={t(lang, 'syncInterval')}>
      <h3 className="chart-title">{t(lang, 'syncInterval')}</h3>
      <LoadState loading={loading} error={error} onRetry={retry} />
      {!loading && !error && (
        <form className="settings-form" onSubmit={(event: FormEvent) => { event.preventDefault(); save() }}>
          <div className="form-group">
            <label htmlFor="sync-interval-minutes">{t(lang, 'syncIntervalMinutes')}</label>
            <input id="sync-interval-minutes" data-testid="sync-interval-minutes" type="number"
              min={1} max={60} step={1} value={minutes === '' ? cfg.interval_minutes : minutes}
              onChange={(event) => setMinutes(event.target.value === '' ? '' : Number(event.target.value))} />
            <p className="settings-meta">{t(lang, 'syncIntervalHint')}</p>
          </div>
          {lastSync && (
            <p data-testid="sync-last" className="settings-meta">
              {t(lang, 'lastSync')}: {formatDateTimeInSystem(lastSync, calendarSystem, lang)}
            </p>
          )}
          <button data-testid="sync-interval-save" type="submit" className="btn-primary">{t(lang, 'save')}</button>
        </form>
      )}
      {saved && <p data-testid="sync-interval-saved" className="success-message">{t(lang, 'saved')}</p>}
      {saveError && <p data-testid="sync-interval-error" role="alert" className="error-message">{t(lang, 'loadError')}: {saveError}</p>}
    </section>
  )
}

/** Default usage basis (round 3, 2026-12-01): the system-wide setting
 * a service with no explicit basis resolves from. Initially 'based on
 * service group'; the admin can change it to based-on-customer or an
 * explicit download / upload / both. GET/PUT
 * /settings/default-traffic-basis {default_traffic_basis, choices}. */
function DefaultTrafficBasisSection({ lang }: { lang: Lang }) {
  const fallback = { default_traffic_basis: 'service_group', choices: ['service_group', 'customer', 'download', 'upload', 'both'] }
  const { data, loading, error, retry } = useLiveQuery<typeof fallback>(
    '/settings/default-traffic-basis', fallback,
  )
  const cfg = { ...fallback, ...data }
  const [value, setValue] = useState<string>('')
  const [saved, setSaved] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  async function save() {
    setSaved(false)
    setSaveError(null)
    try {
      await apiPut('/settings/default-traffic-basis', {
        default_traffic_basis: value === '' ? cfg.default_traffic_basis : value,
      })
      setValue('')
      setSaved(true)
      retry()
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : String(err))
    }
  }
  return (
    <section data-testid="default-traffic-basis-section" className="glass-card chart-card" aria-label={t(lang, 'defaultTrafficBasis')}>
      <h3 className="chart-title">{t(lang, 'defaultTrafficBasis')}</h3>
      <LoadState loading={loading} error={error} onRetry={retry} />
      {!loading && !error && (
        <form className="settings-form" onSubmit={(event: FormEvent) => { event.preventDefault(); save() }}>
          <div className="form-group">
            <label htmlFor="default-traffic-basis">{t(lang, 'defaultTrafficBasis')}</label>
            <select id="default-traffic-basis" data-testid="default-traffic-basis"
              value={value === '' ? cfg.default_traffic_basis : value}
              onChange={(event) => setValue(event.target.value)}>
              <option value="service_group">{t(lang, 'basisFromServiceGroup')}</option>
              <option value="customer">{t(lang, 'basisFromCustomer')}</option>
              <option value="download">{t(lang, 'basisDownload')}</option>
              <option value="upload">{t(lang, 'basisUpload')}</option>
              <option value="both">{t(lang, 'basisBoth')}</option>
            </select>
            <p className="settings-meta">{t(lang, 'defaultTrafficBasisNote')}</p>
          </div>
          <button data-testid="default-traffic-basis-save" type="submit" className="btn-primary">{t(lang, 'save')}</button>
        </form>
      )}
      {saved && <p data-testid="default-traffic-basis-saved" className="success-message">{t(lang, 'saved')}</p>}
      {saveError && <p data-testid="default-traffic-basis-error" role="alert" className="error-message">{t(lang, 'loadError')}: {saveError}</p>}
    </section>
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

/** Languages management: managed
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
                        {' · '}{language.direction === 'rtl' ? t(lang, 'directionRtl') : t(lang, 'directionLtr')}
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
  | 'webhooks' | 'social' | 'captcha' | 'widgets' | 'animations' | 'languages' | 'api-keys' | 'sync'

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
  { id: 'animations', label: 'animationSettings' },
  { id: 'languages', label: 'languages' },
  { id: 'api-keys', label: 'apiKeys' },
  { id: 'sync', label: 'syncInterval' },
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


/** Display calendar (user, 2026-12-02): the per-admin calendar_system
 * setting (Jalali/Gregorian/Hijri, default Jalali) as a 3-option
 * selector in Settings > General. It writes the SAME stored value the
 * header calendar popover switches — context.setCalendarSystem, which
 * persists via calendarPrefs (server PUT in real mode, localStorage in
 * demo/mock mode) — so the two controls can never disagree, and every
 * date the panel displays follows this system. No new setting key. */
function DisplayCalendarSection({ lang }: { lang: Lang }) {
  const { calendarSystem, setCalendarSystem } = useApp()
  return (
    <section data-testid="display-calendar-section" className="glass-card chart-card" aria-label={t(lang, 'displayCalendar')}>
      <h3 className="chart-title">{t(lang, 'displayCalendar')}</h3>
      <div className="cal-systems" role="group" aria-label={t(lang, 'calendarSystem')}>
        {CALENDAR_SYSTEMS.map((system: CalendarSystem) => (
          <button
            key={system}
            type="button"
            data-testid={`display-calendar-${system}`}
            aria-pressed={system === calendarSystem}
            className={`cal-chip${system === calendarSystem ? ' active' : ''}`}
            onClick={() => setCalendarSystem(system)}
          >
            {t(lang, system)}
          </button>
        ))}
      </div>
      <p className="settings-meta">{t(lang, 'displayCalendarHint')}</p>
    </section>
  )
}


/** Animation settings (user, 2026-12-04): one instant-apply checkbox
 * per scene part (see animationPrefs.ts for the canonical part list).
 * No Save button — like the calendar chips, flipping a toggle writes
 * straight through context.setAnimationPart, which persists via
 * animationPrefs (server PUT in real mode, localStorage in demo/mock
 * mode), so the Settings control and the scene can never disagree.
 * Micro-animations (live badge, status dots, entrances, modal pops)
 * stay always-on and have no toggle here. */
function AnimationSettingsSection({ lang }: { lang: Lang }) {
  const { animationParts, setAnimationPart, animationScope, setAnimationScope, isAnimationLocked } = useApp()
  // Scope switch (user, 2026-12-06): admin-only — the admin decides
  // whether the animation settings are global for everyone or
  // per-admin. Same gate as the admin-sessions page/nav
  // (usePermissions: admin/super_admin role or sessions.manage).
  const { isAdmin } = usePermissions()
  return (
    <section data-testid="animation-settings-section" className="glass-card chart-card" aria-label={t(lang, 'animationSettings')}>
      <h3 className="chart-title">{t(lang, 'animationSettings')}</h3>
      <p className="settings-meta">{t(lang, 'animationSettingsHint')}</p>
      {isAdmin && (
        <div className="form-group" role="group" aria-label={t(lang, 'animationSettings')}>
          <p className="settings-meta">{t(lang, 'animationScopeHint')}</p>
          <label>
            <input type="radio" name="animation-scope" data-testid="animation-scope-global"
              checked={animationScope === 'global'}
              onChange={() => setAnimationScope('global')} />
            {' '}{t(lang, 'animationScopeGlobal')}
          </label>
          <label>
            <input type="radio" name="animation-scope" data-testid="animation-scope-per-admin"
              checked={animationScope === 'per_admin'}
              onChange={() => setAnimationScope('per_admin')} />
            {' '}{t(lang, 'animationScopePerAdmin')}
          </label>
        </div>
      )}
      {isAnimationLocked && (
        <p data-testid="animation-global-note" className="settings-meta">{t(lang, 'animationGlobalNote')}</p>
      )}
      {ANIMATION_PARTS.map((part) => (
        <div key={part} className="form-group">
          <label>
            <input type="checkbox" data-testid={`animation-${part}`}
              checked={animationParts[part]}
              disabled={isAnimationLocked}
              onChange={(event) => setAnimationPart(part, event.target.checked)} />
            {' '}{t(lang, ANIMATION_PART_LABELS[part])}
          </label>
        </div>
      ))}
    </section>
  )
}


export function SettingsPage() {
  const { lang, setLang, navigate } = useApp()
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
        <DisplayCalendarSection lang={lang} />
      </div>
      <div className="col-span-full">
        <SiteSection lang={lang} />
      </div>
      <div className="col-span-full">
        <PanelNameSection lang={lang} />
      </div>
      <div className="col-span-full">
        <DefaultWeatherSection lang={lang} />
      </div>
      <div className="col-span-full">
        <WeatherProviderSection lang={lang} />
      </div>
      <div className="col-span-full">
        <button data-testid="settings-admins-link" type="button" className="btn-ghost"
          onClick={() => navigate('admins')}>
          {t(lang, 'settingsAdminsLink')}
        </button>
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
      {tab === 'animations' && (
        <div className="col-span-full">
          <AnimationSettingsSection lang={lang} />
        </div>
      )}
      {tab === 'languages' && (
        <div className="col-span-full">
          <LanguagesSection lang={lang} />
        </div>
      )}
      {tab === 'api-keys' && (
        <div className="col-span-full">
          <ApiKeysSection lang={lang} />
        </div>
      )}
      {tab === 'sync' && (
        <div className="col-span-full">
          <SyncIntervalSection lang={lang} />
        </div>
      )}
      {tab === 'sync' && (
        <div className="col-span-full">
          <DefaultTrafficBasisSection lang={lang} />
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
