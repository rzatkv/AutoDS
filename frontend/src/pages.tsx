import { useState } from 'react'
import type { FormEvent } from 'react'
import { apiGet, apiPost } from './api'
import { useApp } from './context'
import { formatBytes, t } from './i18n'
import { useApiGet } from './hooks'
import { AlertsWidget, ReportsWidget, ServiceStatusWidget, UsageWidget } from './components/widgets'

type Row = Record<string, string | number | boolean>

function PageIntro({ title, note }: { title: string; note?: string }) {
  return (
    <div className="col-span-full">
      <h2 className="text-xl font-bold">{title}</h2>
      {note && <p className="mt-1 text-sm text-slate-500">{note}</p>}
    </div>
  )
}

function DataTable({ rows, testId }: { rows: Row[]; testId: string }) {
  const { lang } = useApp()
  if (rows.length === 0) return <p className="text-sm text-slate-500">{t(lang, 'loading')}</p>
  const columns = Object.keys(rows[0])
  return (
    <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700">
      <table data-testid={testId} className="w-full text-sm">
        <thead className="bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
          <tr>{columns.map((column) => <th key={column} className="p-2 text-start">{column}</th>)}</tr>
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

export function LoginPage() {
  const { lang, signIn, navigate } = useApp()
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState(false)

  async function submit(event: FormEvent) {
    event.preventDefault()
    try {
      await apiPost('/auth/login', { identifier: username, password })
      setError(false)
      signIn()
      navigate('dashboard')
    } catch {
      setError(true)
    }
  }

  return (
    <div data-testid="login-page" className="col-span-full mx-auto w-full max-w-md rounded-2xl border p-6 shadow-sm dark:border-slate-700">
      <h2 className="mb-4 text-xl font-bold">{t(lang, 'loginTitle')}</h2>
      <form onSubmit={submit} data-testid="login-form" className="space-y-3">
        <label className="block text-sm">
          {t(lang, 'username')}
          <input data-testid="login-username" value={username}
            onChange={(event) => setUsername(event.target.value)}
            className="mt-1 w-full rounded-lg border p-2 dark:bg-slate-800" />
        </label>
        <label className="block text-sm">
          {t(lang, 'password')}
          <input data-testid="login-password" type="password" value={password}
            onChange={(event) => setPassword(event.target.value)}
            className="mt-1 w-full rounded-lg border p-2 dark:bg-slate-800" />
        </label>
        <button data-testid="login-submit" type="submit"
          className="w-full rounded-lg bg-brand-600 px-4 py-2 text-white">
          {t(lang, 'login')}
        </button>
      </form>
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

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (values.password !== values.confirm) {
      setMismatch(true)
      return
    }
    setMismatch(false)
    await apiPost('/auth/register', values)
    setSent(true)
  }

  return (
    <div data-testid="register-page" className="col-span-full mx-auto w-full max-w-md rounded-2xl border p-6 shadow-sm dark:border-slate-700">
      <h2 className="mb-2 text-xl font-bold">{t(lang, 'registerTitle')}</h2>
      <p className="mb-4 text-sm text-slate-500">{t(lang, 'registerNote')}</p>
      <form data-testid="register-form" onSubmit={submit} className="space-y-3">
        {(['username', 'email', 'fullName', 'password'] as const).map((field) => (
          <label key={field} className="block text-sm">
            {t(lang, field === 'fullName' ? 'fullName' : field)}
            <input data-testid={`register-${field}`} type={field === 'password' ? 'password' : 'text'}
              value={values[field]}
              onChange={(event) => setValues({ ...values, [field]: event.target.value })}
              className="mt-1 w-full rounded-lg border p-2 dark:bg-slate-800" />
          </label>
        ))}
        <label className="block text-sm">
          {t(lang, 'confirmPassword')}
          <input data-testid="register-confirm" type="password" value={values.confirm}
            onChange={(event) => setValues({ ...values, confirm: event.target.value })}
            className="mt-1 w-full rounded-lg border p-2 dark:bg-slate-800" />
        </label>
        <button data-testid="register-submit" type="submit"
          className="w-full rounded-lg bg-brand-600 px-4 py-2 text-white">{t(lang, 'submit')}</button>
      </form>
      {mismatch && <p role="alert" data-testid="register-mismatch" className="mt-3 text-sm text-rose-600">{t(lang, 'error')}</p>}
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
  const { lang } = useApp()
  const [search, setSearch] = useState('')
  const { data } = useApiGet<{ services: Row[] }>('/services', { services: [] })
  const rows = data.services.filter((row) =>
    String(row.public_id).toLowerCase().includes(search.toLowerCase()))
  return (
    <>
      <PageIntro title={t(lang, 'services')} />
      <div className="col-span-full">
        <input data-testid="service-search" value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder={t(lang, 'search')}
          className="mb-3 w-full rounded-lg border p-2 dark:bg-slate-800" />
        <DataTable rows={rows} testId="services-table" />
      </div>
    </>
  )
}

export function UsagePage() {
  const { lang } = useApp()
  const [granularity, setGranularity] = useState<'daily' | 'weekly' | 'monthly'>('daily')
  const { data } = useApiGet<{ rows: Array<{ period: string; bytes_total: number }> }>(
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
        <ul data-testid="series-list">
          {data.rows.map((row) => (
            <li key={row.period} className="flex justify-between border-b py-1 text-sm">
              <span>{row.period}</span><span>{formatBytes(row.bytes_total, lang)}</span>
            </li>
          ))}
        </ul>
      </div>
    </>
  )
}

export function ReportsPage() {
  const { lang } = useApp()
  const [exported, setExported] = useState<string | null>(null)
  async function exportReport(output: 'json' | 'csv') {
    const result = await apiGet(`/reports/usage?output=${output}`)
    setExported(`${result.source}:${output}`)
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
      </div>
    </>
  )
}

export function ProfilePage() {
  const { lang } = useApp()
  return (
    <>
      <PageIntro title={t(lang, 'profile')} />
      <div data-testid="profile-card" className="rounded-xl border p-4 text-sm dark:border-slate-700">
        <p><span className="text-slate-500">{t(lang, 'role')}: </span>super_admin</p>
        <p><span className="text-slate-500">{t(lang, 'language')}: </span>{lang.toUpperCase()}</p>
      </div>
    </>
  )
}

export function NfsenPage() {
  const { lang } = useApp()
  const { data } = useApiGet<{ sources: Row[] }>('/nfsen-sources', { sources: [] })
  return (
    <>
      <PageIntro title={t(lang, 'nfsenSources')} note={t(lang, 'mockOnly')} />
      <div className="col-span-full">
        <DataTable rows={data.sources} testId="nfsen-table" />
        <div className="mt-3 flex gap-2">
          <button data-testid="nfsen-add" type="button" onClick={() => apiPost('/nfsen-sources/create', {})}
            className="rounded-lg bg-brand-600 px-3 py-2 text-sm text-white">{t(lang, 'add')}</button>
          <button data-testid="nfsen-disable" type="button" onClick={() => apiPost('/nfsen-sources/1/toggle', { is_active: false })}
            className="rounded-lg border px-3 py-2 text-sm">{t(lang, 'disable')}</button>
        </div>
      </div>
    </>
  )
}

export function TemplatesPage() {
  const { lang } = useApp()
  const [result, setResult] = useState<string | null>(null)
  const { data } = useApiGet<{ templates: Row[] }>('/command-templates', { templates: [] })
  return (
    <>
      <PageIntro title={t(lang, 'commandTemplates')} note={t(lang, 'mockOnly')} />
      <div className="col-span-full">
        <DataTable rows={data.templates} testId="templates-table" />
        <button data-testid="template-dry-run" type="button"
          onClick={async () => {
            const response = await apiPost<{ rendered_text: string }>('/command-templates/1/versions/1/dry-run', {})
            setResult(response.data.rendered_text || 'mock')
          }}
          className="mt-3 rounded-lg border px-3 py-2 text-sm">
          {t(lang, 'dryRun')}
        </button>
        {result && <pre data-testid="dry-run-result" className="mt-2 rounded-lg bg-slate-100 p-3 text-xs dark:bg-slate-800">{result}</pre>}
      </div>
    </>
  )
}

export function PoliciesPage() {
  const { lang } = useApp()
  const { data } = useApiGet<{ policies: Row[] }>('/policies', { policies: [] })
  return (
    <>
      <PageIntro title={t(lang, 'policies')} />
      <div className="col-span-full">
        <DataTable rows={data.policies} testId="policies-table" />
        <button data-testid="policy-toggle" type="button"
          onClick={() => apiPost('/policies/1/toggle', { is_active: false })}
          className="mt-3 rounded-lg border px-3 py-2 text-sm">{t(lang, 'disable')}</button>
      </div>
    </>
  )
}
