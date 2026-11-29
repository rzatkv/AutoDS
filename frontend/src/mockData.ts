export type UsageSummary = {
  service_id: number
  public_id: string
  quota_bytes: number
  used_bytes: number
  remaining_bytes: number
  used_percent: number
  is_incomplete: boolean
}

export type Alert = {
  id: number
  threshold_percent: number
  severity: 'info' | 'warning' | 'critical'
  triggered_at: string
}

export type ServiceItem = {
  id: number
  public_id: string
  status: string
  package: string
  monthly_quota_bytes: number
}

const summary: UsageSummary = {
  service_id: 1,
  public_id: 'ADS-SRV-2026-000001',
  quota_bytes: 1099511627776,
  used_bytes: 329853488332,
  remaining_bytes: 769658139444,
  used_percent: 30,
  is_incomplete: false,
}

const alerts: Alert[] = [
  { id: 1, threshold_percent: 50, severity: 'info', triggered_at: '2026-11-20T10:00:00Z' },
  { id: 2, threshold_percent: 80, severity: 'warning', triggered_at: '2026-11-21T10:00:00Z' },
]

const services: ServiceItem[] = [
  { id: 1, public_id: 'ADS-SRV-2026-000001', status: 'active', package: 'DS-PRO-100', monthly_quota_bytes: 1099511627776 },
  { id: 2, public_id: 'ADS-SRV-2026-000002', status: 'suspended', package: 'DS-LITE-50', monthly_quota_bytes: 53687091200 },
]

export type SeriesGranularity = 'daily' | 'weekly' | 'monthly'

// Each granularity has its own distinct series: different periods and totals,
// so switching granularity visibly changes the data.
const series: Record<SeriesGranularity, Array<{ period: string; bytes_total: number }>> = {
  daily: [
    { period: '2026-11-18', bytes_total: 107374182400 },
    { period: '2026-11-19', bytes_total: 118111600640 },
    { period: '2026-11-20', bytes_total: 96636764160 },
    { period: '2026-11-21', bytes_total: 124554051584 },
    { period: '2026-11-22', bytes_total: 102005473280 },
    { period: '2026-11-23', bytes_total: 139586437120 },
    { period: '2026-11-24', bytes_total: 112742891520 },
  ],
  weekly: [
    { period: '2026-W44', bytes_total: 644245094400 },
    { period: '2026-W45', bytes_total: 697932185600 },
    { period: '2026-W46', bytes_total: 612032839680 },
    { period: '2026-W47', bytes_total: 751619276800 },
  ],
  monthly: [
    { period: '2026-09', bytes_total: 2576980377600 },
    { period: '2026-10', bytes_total: 2899102924800 },
    { period: '2026-11', bytes_total: 3298534883328 },
  ],
}

export function seriesFor(granularity: string): Array<{ period: string; bytes_total: number }> {
  if (granularity === 'weekly') return series.weekly
  if (granularity === 'monthly') return series.monthly
  return series.daily
}

const nfsenSources = [
  { id: 1, name: 'lab-src-01', flow_version: 'v9', is_active: true, collector: '127.0.0.1:2055' },
]
const templates = [
  { id: 1, name: 'AUTODS-THROTTLE', purpose: 'quota throttle', version: 1, status: 'approved' },
]
const policies = [
  { id: 1, name: 'Quota-80', action: 'throttle', quota_percent_trigger: 80, is_active: true },
]

const devices = [
  { id: 1, hostname: 'srv-01', role: 'router', address: '10.200.0.11', status: 'active' },
  { id: 2, hostname: 'sw-01', role: 'switch', address: '10.200.0.12', status: 'active' },
  { id: 3, hostname: 'ilo-01', role: 'ilo', address: '10.200.0.13', status: 'suspended' },
]

const admins = [
  { id: 1, username: 'admin', role: 'super_admin', is_active: true },
  { id: 2, username: 'ops', role: 'operator', is_active: true },
  { id: 3, username: 'viewer', role: 'viewer', is_active: false },
]

const auditLogs = [
  { id: 1, actor: 'admin', action: 'login', target: 'console', created_at: '2026-11-24T09:00:00Z' },
  { id: 2, actor: 'admin', action: 'policy_toggle', target: 'Quota-80', created_at: '2026-11-24T09:12:00Z' },
  { id: 3, actor: 'ops', action: 'dry_run', target: 'AUTODS-THROTTLE', created_at: '2026-11-24T10:05:00Z' },
]

const systemLogs = [
  { id: 1, level: 'info', message: 'usage collection finished', created_at: '2026-11-24T00:05:00Z' },
  { id: 2, level: 'warning', message: 'nfsen source lab-src-01 slow response', created_at: '2026-11-24T01:20:00Z' },
  { id: 3, level: 'error', message: 'notification retry 2/6 for alert 2', created_at: '2026-11-24T02:40:00Z' },
]

const notificationChannels = [
  { id: 1, kind: 'email', is_active: true },
  { id: 2, kind: 'telegram', is_active: true },
  { id: 3, kind: 'sms', is_active: false },
]

const notificationHistory = [
  { id: 1, channel: 'email', subject: 'quota 80% reached', status: 'sent', created_at: '2026-11-21T10:00:00Z' },
  { id: 2, channel: 'telegram', subject: 'quota 80% reached', status: 'sent', created_at: '2026-11-21T10:01:00Z' },
  { id: 3, channel: 'sms', subject: 'quota 95% reached', status: 'failed', created_at: '2026-11-22T08:30:00Z' },
]

const topConsumers = [
  { public_id: 'ADS-SRV-2026-000001', bytes_total: 329853488332 },
  { public_id: 'ADS-SRV-2026-000002', bytes_total: 214748364800 },
]

const settings = {
  site_name: 'AutoDS',
  default_quota_gb: 1024,
  alert_thresholds: '50,80,90,95,100',
  language: 'fa',
}

export function mockGet(path: string): unknown {
  const [clean, queryString] = path.split('?')
  const query = new URLSearchParams(queryString || '')
  if (clean.includes('/usage/dashboard')) {
    return { service: { id: 1, public_id: summary.public_id }, summary, charts: series, alerts }
  }
  if (clean.includes('/usage/summary')) return summary
  if (clean.includes('/usage/alerts')) return { alerts }
  if (clean.includes('/usage/series')) {
    return { rows: seriesFor(query.get('granularity') || 'daily') }
  }
  if (clean.match(/\/services\/\d+\/usage/)) {
    return { rows: series.daily }
  }
  if (clean.match(/\/services\/\d+$/)) {
    const id = Number(clean.split('/').pop())
    return services.find((service) => service.id === id) || {}
  }
  if (clean.includes('/services')) return { services }
  if (clean.includes('/nfsen-sources')) return { sources: nfsenSources }
  if (clean.includes('/command-templates')) return { templates }
  if (clean.includes('/policies')) return { policies }
  if (clean.includes('/reports/top-consumers')) return { rows: topConsumers }
  if (clean.includes('/reports/peak-analysis')) {
    return { peak_period: '2026-11-24', peak_bytes: 139586437120 }
  }
  if (clean.includes('/reports')) return { rows: series.daily }
  if (clean.includes('/devices')) return { devices }
  if (clean.includes('/admins')) return { admins }
  if (clean.includes('/audit-logs')) return { logs: auditLogs }
  if (clean.includes('/system-logs')) return { logs: systemLogs }
  if (clean.includes('/notifications/history')) return { history: notificationHistory }
  if (clean.includes('/notifications/channels')) return { channels: notificationChannels }
  if (clean.includes('/settings')) return settings
  if (clean.includes('/auth/login')) return { status: 'ok', token: 'mock-token' }
  if (clean.includes('/auth/register')) return { status: 'ok', detail: 'request recorded' }
  return {}
}
