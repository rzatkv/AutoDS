import { useState } from 'react'
import type { FormEvent } from 'react'
import { apiGet, apiPost } from './api'
import { useApp } from './context'
import { formatBytes, t } from './i18n'
import { useApiGet } from './hooks'
import { AlertsWidget, ReportsWidget, ServiceStatusWidget, UsageChart, UsageWidget } from './components/widgets'
import { LanguageToggle, ThemeToggle } from './components/Layout'

type Row = Record<string, string | number | boolean>

export function PageIntro({ title, note }: { title: string; note?: string }) {
  return (
    <div className="col-span-full">
      <h2 className="text-xl font-bold">{title}</h2>
      {note && <p className="mt-1 text-sm text-slate-500">{note}</p>}
    </div>
  )
}

/** Shared loading / error / empty states for API-backed pages. */
export function LoadState({ loading, error, onRetry }: {
  loading: boolean
  error: string | null
  onRetry?: () => void
}) {
  const { lang } = useApp()
  if (loading) {
    return <p data-testid="loading-state" className="text-sm text-slate-500">{t(lang, 'loading')}</p>
  }
  if (error) {
    return (
      <div data-testid="error-state" role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700 dark:border-rose-900 dark:bg-rose-950 dark:text-rose-300">
        <p>{t(lang, 'loadError')}: {error}</p>
        {onRetry && (
          <button type="button" data-testid="retry-load" onClick={onRetry}
            className="mt-2 rounded-lg border px-3 py-1 text-sm">
            {t(lang, 'retry')}
          </button>
        )}
      </div>
    )
  }
  return null
}

export function DataTable({ rows, testId, caption }: { rows: Row[]; testId: string; caption?: string }) {
  const { lang } = useApp()
  if (rows.length === 0) {
    return <p data-testid={`${testId}-empty`} className="text-sm text-slate-500">{t(lang, 'noResults')}</p>
  }
  const columns = Object.keys(rows[0])
  return (
    <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700">
      <table data-testid={testId} className="w-full text-sm">
        {caption && <caption className="p-2 text-start text-sm font-semibold">{caption}</caption>}
        <thead className="bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
          <tr>{columns.map((column) => <th key={column} scope="col" className="p-2 text-start">{column}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={index} className="border-t border-slate-100 dark:border-slate-800">
              {columns.map((column) => <td key={column} className="p-2">{String(row[column])}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

type LoginResponse = { token?: string; username?: string; role?: string; status?: string }

export function LoginPage() {
  const { lang, signIn, navigate } = useApp()
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState(false)

  async function submit(event: FormEvent) {
    event.preventDefault()
    try {
      const result = await apiPost<LoginResponse>('/auth/login', { identifier: username, password })
      const token = result.data.token
      if (!token) throw new Error('no token in login response')
      setError(false)
      signIn(token, { username: result.data.username || username, role: result.data.role })
      navigate('dashboard')
    } catch {
      setError(true)
    }
  }

  /** Demo entry: no backend, no credentials — signs in as the demo user. */
  function enterDemo() {
    setError(false)
    signIn('mock-token', { username: 'demo', role: 'super_admin' })
    navigate('dashboard')
  }

  return (
    <div data-testid="login-page" className="col-span-full mx-auto w-full max-w-md rounded-2xl border p-6 shadow-sm dark:border-slate-700">
      <div className="mb-4 flex items-center justify-end gap-2">
        <LanguageToggle />
        <ThemeToggle />
      </div>
      <p className="mb-2 inline-block rounded-full bg-brand-100 px-3 py-1 text-xs font-semibold text-brand-700 dark:bg-slate-800 dark:text-brand-100">
        {t(lang, 'demoMode')}
      </p>
      <h2 className="mb-2 text-xl font-bold">{t(lang, 'loginTitle')}</h2>
      <p data-testid="demo-hint" className="mb-4 text-sm text-slate-500">{t(lang, 'demoHint')}</p>
      <form onSubmit={submit} data-testid="login-form" className="space-y-3">
        <label htmlFor="login-username" className="block text-sm">
          {t(lang, 'username')}
          <input id="login-username" data-testid="login-username" value={username} required minLength={3}
            onChange={(event) => setUsername(event.target.value)}
            className="mt-1 w-full rounded-lg border p-2 dark:bg-slate-800" />
        </label>
        <label htmlFor="login-password" className="block text-sm">
          {t(lang, 'password')}
          <input id="login-password" data-testid="login-password" type="password" value={password} required minLength={6}
            onChange={(event) => setPassword(event.target.value)}
            className="mt-1 w-full rounded-lg border p-2 dark:bg-slate-800" />
        </label>
        <button data-testid="login-submit" type="submit"
          className="w-full rounded-lg bg-brand-600 px-4 py-2 text-white">
          {t(lang, 'login')}
        </button>
      </form>
      <button data-testid="demo-login" type="button" onClick={enterDemo}
        className="mt-3 w-full rounded-lg border border-brand-600 px-4 py-2 text-sm font-semibold text-brand-600 dark:text-brand-100">
        {t(lang, 'demoEnter')}
      </button>
      {error && <p data-testid="login-error" role="alert" className="mt-3 text-sm text-rose-600">{t(lang, 'invalidCredentials')}</p>}
      <button data-testid="go-register" type="button" onClick={() => navigate('register')}
        className="mt-4 text-sm text-brand-600 underline">
        {t(lang, 'register')}
      </button>
    </div>
  )
}

export function RegisterPage() {
  const { lang, navigate } = useApp()
  const [values, setValues] = useState({ username: '', email: '', fullName: '', password: '', confirm: '' })
  const [sent, setSent] = useState(false)
  const [mismatch, setMismatch] = useState(false)
  const [error, setError] = useState(false)

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (values.password !== values.confirm) {
      setMismatch(true)
      return
    }
    setMismatch(false)
    try {
      await apiPost('/auth/register', values)
      setError(false)
      setSent(true)
    } catch {
      setError(true)
    }
  }

  return (
    <div data-testid="register-page" className="col-span-full mx-auto w-full max-w-md rounded-2xl border p-6 shadow-sm dark:border-slate-700">
      <div className="mb-4 flex items-center justify-end gap-2">
        <LanguageToggle />
        <ThemeToggle />
      </div>
      <h2 className="mb-2 text-xl font-bold">{t(lang, 'registerTitle')}</h2>
      <p className="mb-4 text-sm text-slate-500">{t(lang, 'registerNote')}</p>
      <form data-testid="register-form" onSubmit={submit} className="space-y-3">
        {(['username', 'email', 'fullName', 'password'] as const).map((field) => (
          <label key={field} htmlFor={`register-${field}`} className="block text-sm">
            {t(lang, field === 'fullName' ? 'fullName' : field)}
            <input id={`register-${field}`} data-testid={`register-${field}`}
              type={field === 'email' ? 'email' : field === 'password' ? 'password' : 'text'}
              required minLength={field === 'password' ? 8 : field === 'username' ? 3 : 2}
              value={values[field]}
              onChange={(event) => setValues({ ...values, [field]: event.target.value })}
              className="mt-1 w-full rounded-lg border p-2 dark:bg-slate-800" />
          </label>
        ))}
        <label htmlFor="register-confirm" className="block text-sm">
          {t(lang, 'confirmPassword')}
          <input id="register-confirm" data-testid="register-confirm" type="password" required minLength={8} value={values.confirm}
            onChange={(event) => setValues({ ...values, confirm: event.target.value })}
            className="mt-1 w-full rounded-lg border p-2 dark:bg-slate-800" />
        </label>
        <button data-testid="register-submit" type="submit"
          className="w-full rounded-lg bg-brand-600 px-3 py-2 text-sm text-white">{t(lang, 'submit')}</button>
      </form>
      {mismatch && <p role="alert" data-testid="register-mismatch" className="mt-3 text-sm text-rose-600">{t(lang, 'error')}</p>}
      {error && <p role="alert" data-testid="register-error" className="mt-3 text-sm text-rose-600">{t(lang, 'loadError')}</p>}
      {sent && <p data-testid="register-success" className="mt-3 text-sm text-emerald-600">{t(lang, 'requestSent')}</p>}
      <button type="button" onClick={() => navigate('login')} className="mt-4 text-sm underline">{t(lang, 'login')}</button>
    </div>
  )
}

export function DashboardPage() {
  const { lang } = useApp()
  return (
    <>
      <PageIntro title={t(lang, 'dashboard')} note={t(lang, 'mockOnly')} />
      <UsageWidget />
      <AlertsWidget />
      <ServiceStatusWidget />
      <ReportsWidget />
    </>
  )
}

export function ServicesPage() {
  const { lang, navigate } = useApp()
  const [search, setSearch] = useState('')
  const { data, loading, error, retry } = useApiGet<{ services: Row[] }>('/services', { services: [] })
  const rows = data.services.filter((row) =>
    String(row.public_id).toLowerCase().includes(search.toLowerCase()))
  return (
    <>
      <PageIntro title={t(lang, 'services')} />
      <div className="col-span-full">
        <label htmlFor="service-search" className="sr-only">{t(lang, 'search')}</label>
        <input id="service-search" data-testid="service-search" value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder={t(lang, 'search')}
          className="mb-3 w-full rounded-lg border p-2 dark:bg-slate-800" />
        <LoadState loading={loading} error={error} onRetry={retry} />
        {!loading && !error && (
          <>
            <DataTable rows={rows} testId="services-table" caption={t(lang, 'services')} />
            <button data-testid="service-detail-link" type="button" onClick={() => navigate('service-detail')}
              className="mt-3 rounded-lg border px-3 py-2 text-sm">{t(lang, 'details')}</button>
          </>
        )}
      </div>
    </>
  )
}

export function UsagePage() {
  const { lang } = useApp()
  const [granularity, setGranularity] = useState<'daily' | 'weekly' | 'monthly'>('daily')
  const { data, loading, error, retry } = useApiGet<{ rows: Array<{ period: string; bytes_total: number }> }>(
    `/usage/series?granularity=${granularity}`, { rows: [] },
  )
  return (
    <>
      <PageIntro title={t(lang, 'usageAlerts')} />
      <UsageWidget />
      <AlertsWidget />
      <div className="col-span-full rounded-xl border p-4 dark:border-slate-700">
        <div className="mb-3 flex gap-2">
          {(['daily', 'weekly', 'monthly'] as const).map((value) => (
            <button key={value} type="button" data-testid={`granularity-${value}`}
              onClick={() => setGranularity(value)}
              className={`rounded-lg px-3 py-1 text-sm ${granularity === value ? 'bg-brand-600 text-white' : 'border'}`}>
              {t(lang, value)}
            </button>
          ))}
        </div>
        <LoadState loading={loading} error={error} onRetry={retry} />
        {!loading && !error && (
          <>
            <UsageChart rows={data.rows} testId="usage-chart" />
            <ul data-testid="series-list">
              {data.rows.map((row) => (
                <li key={row.period} className="flex justify-between border-b py-1 text-sm">
                  <span>{row.period}</span><span>{formatBytes(row.bytes_total, lang)}</span>
                </li>
              ))}
            </ul>
            {data.rows.length === 0 && <p className="text-sm text-slate-500">{t(lang, 'noResults')}</p>}
          </>
        )}
      </div>
    </>
  )
}

export function ReportsPage() {
  const { lang } = useApp()
  const [exported, setExported] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  async function exportReport(output: 'json' | 'csv') {
    setError(null)
    try {
      const result = await apiGet(`/reports/usage?output=${output}`)
      setExported(`${result.source}:${output}`)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }
  return (
    <>
      <PageIntro title={t(lang, 'reports')} />
      <ReportsWidget />
      <div className="col-span-full flex gap-2">
        <button data-testid="export-json" type="button" onClick={() => exportReport('json')}
          className="rounded-lg bg-brand-600 px-3 py-2 text-sm text-white">{t(lang, 'exportJson')}</button>
        <button data-testid="export-csv" type="button" onClick={() => exportReport('csv')}
          className="rounded-lg border px-3 py-2 text-sm">{t(lang, 'exportCsv')}</button>
        {exported && <span data-testid="export-result" className="self-center text-sm text-emerald-600">{exported}</span>}
        {error && <span data-testid="export-error" role="alert" className="self-center text-sm text-rose-600">{t(lang, 'loadError')}: {error}</span>}
      </div>
    </>
  )
}

export function ProfilePage() {
  const { lang, user } = useApp()
  return (
    <>
      <PageIntro title={t(lang, 'profile')} />
      <div data-testid="profile-card" className="rounded-xl border p-4 text-sm dark:border-slate-700">
        <p><span className="text-slate-500">{t(lang, 'username')}: </span>{user?.username || '—'}</p>
        {user?.role && (
          <p><span className="text-slate-500">{t(lang, 'role')}: </span>{user.role}</p>
        )}
        <p><span className="text-slate-500">{t(lang, 'language')}: </span>{lang.toUpperCase()}</p>
      </div>
    </>
  )
}

export function NfsenPage() {
  const { lang } = useApp()
  const { data, loading, error, retry } = useApiGet<{ sources: Row[] }>('/nfsen-sources', { sources: [] })
  const [notice, setNotice] = useState<string | null>(null)
  async function run(action: () => Promise<unknown>) {
    setNotice(null)
    try {
      await action()
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err))
    }
  }
  return (
    <>
      <PageIntro title={t(lang, 'nfsenSources')} note={t(lang, 'mockOnly')} />
      <div className="col-span-full">
        <LoadState loading={loading} error={error} onRetry={retry} />
        {!loading && !error && <DataTable rows={data.sources} testId="nfsen-table" caption={t(lang, 'nfsenSources')} />}
        <div className="mt-3 flex gap-2">
          <button data-testid="nfsen-add" type="button" onClick={() => run(() => apiPost('/nfsen-sources/create', {}))}
            className="rounded-lg bg-brand-600 px-3 py-2 text-sm text-white">{t(lang, 'add')}</button>
          <button data-testid="nfsen-disable" type="button" onClick={() => run(() => apiPost('/nfsen-sources/1/toggle', { is_active: false }))}
            className="rounded-lg border px-3 py-2 text-sm">{t(lang, 'disable')}</button>
        </div>
        {notice && <p data-testid="nfsen-error" role="alert" className="mt-2 text-sm text-rose-600">{t(lang, 'loadError')}: {notice}</p>}
      </div>
    </>
  )
}

export function TemplatesPage() {
  const { lang } = useApp()
  const [result, setResult] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const { data, loading, error: loadError, retry } = useApiGet<{ templates: Row[] }>('/command-templates', { templates: [] })
  return (
    <>
      <PageIntro title={t(lang, 'commandTemplates')} note={t(lang, 'mockOnly')} />
      <div className="col-span-full">
        <LoadState loading={loading} error={loadError} onRetry={retry} />
        {!loading && !loadError && <DataTable rows={data.templates} testId="templates-table" caption={t(lang, 'commandTemplates')} />}
        <button data-testid="template-dry-run" type="button"
          onClick={async () => {
            setError(null)
            try {
              const response = await apiPost<{ rendered_text: string }>('/command-templates/1/versions/1/dry-run', {})
              setResult(response.data.rendered_text || 'mock')
            } catch (err) {
              setError(err instanceof Error ? err.message : String(err))
            }
          }}
          className="mt-3 rounded-lg border px-3 py-2 text-sm">
          {t(lang, 'dryRun')}
        </button>
        {result && <pre data-testid="dry-run-result" className="mt-2 rounded-lg bg-slate-100 p-3 text-xs dark:bg-slate-800">{result}</pre>}
        {error && <p data-testid="template-error" role="alert" className="mt-2 text-sm text-rose-600">{t(lang, 'loadError')}: {error}</p>}
      </div>
    </>
  )
}

export function PoliciesPage() {
  const { lang } = useApp()
  const { data, loading, error, retry } = useApiGet<{ policies: Row[] }>('/policies', { policies: [] })
  const [notice, setNotice] = useState<string | null>(null)
  return (
    <>
      <PageIntro title={t(lang, 'policies')} />
      <div className="col-span-full">
        <LoadState loading={loading} error={error} onRetry={retry} />
        {!loading && !error && <DataTable rows={data.policies} testId="policies-table" caption={t(lang, 'policies')} />}
        <button data-testid="policy-toggle" type="button"
          onClick={async () => {
            setNotice(null)
            try {
              await apiPost('/policies/1/toggle', { is_active: false })
            } catch (err) {
              setNotice(err instanceof Error ? err.message : String(err))
            }
          }}
          className="mt-3 rounded-lg border px-3 py-2 text-sm">{t(lang, 'disable')}</button>
        {notice && <p data-testid="policy-error" role="alert" className="mt-2 text-sm text-rose-600">{t(lang, 'loadError')}: {notice}</p>}
      </div>
    </>
  )
}
