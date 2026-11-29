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
  service_public_id?: string
}

export type ServiceItem = {
  id: number
  public_id: string
  status: string
  package: string
  monthly_quota_bytes: number
  customer?: string
  used_bytes?: number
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
  { id: 1, threshold_percent: 50, severity: 'info', triggered_at: '2026-11-20T10:00:00Z', service_public_id: 'ADS-SRV-2026-000001' },
  { id: 2, threshold_percent: 80, severity: 'warning', triggered_at: '2026-11-21T10:00:00Z', service_public_id: 'ADS-SRV-2026-000001' },
  { id: 3, threshold_percent: 90, severity: 'warning', triggered_at: '2026-11-22T08:15:00Z', service_public_id: 'ADS-SRV-2026-000003' },
  { id: 4, threshold_percent: 95, severity: 'critical', triggered_at: '2026-11-23T14:40:00Z', service_public_id: 'ADS-SRV-2026-000003' },
  { id: 5, threshold_percent: 100, severity: 'critical', triggered_at: '2026-11-24T09:05:00Z', service_public_id: 'ADS-SRV-2026-000004' },
  { id: 6, threshold_percent: 50, severity: 'info', triggered_at: '2026-11-24T11:30:00Z', service_public_id: 'ADS-SRV-2026-000006' },
]

const services: ServiceItem[] = [
  { id: 1, public_id: 'ADS-SRV-2026-000001', status: 'active', package: 'DS-PRO-100', monthly_quota_bytes: 1099511627776, customer: 'demo-customer-01', used_bytes: 329853488332 },
  { id: 2, public_id: 'ADS-SRV-2026-000002', status: 'suspended', package: 'DS-LITE-50', monthly_quota_bytes: 53687091200, customer: 'demo-customer-02', used_bytes: 48318382080 },
  { id: 3, public_id: 'ADS-SRV-2026-000003', status: 'active', package: 'DS-PRO-500', monthly_quota_bytes: 5497558138880, customer: 'demo-customer-03', used_bytes: 5222680231936 },
  { id: 4, public_id: 'ADS-SRV-2026-000004', status: 'active', package: 'DS-STD-200', monthly_quota_bytes: 219902325555, customer: 'demo-customer-04', used_bytes: 219902325555 },
  { id: 5, public_id: 'ADS-SRV-2026-000005', status: 'suspended', package: 'DS-LITE-50', monthly_quota_bytes: 53687091200, customer: 'demo-customer-05', used_bytes: 12884901888 },
  { id: 6, public_id: 'ADS-SRV-2026-000006', status: 'active', package: 'DS-PRO-100', monthly_quota_bytes: 1099511627776, customer: 'demo-customer-06', used_bytes: 601295421440 },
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
    { period: '2026-11-25', bytes_total: 131596421120 },
    { period: '2026-11-26', bytes_total: 98521358336 },
    { period: '2026-11-27', bytes_total: 145980211200 },
    { period: '2026-11-28', bytes_total: 120259084288 },
    { period: '2026-11-29', bytes_total: 137438953472 },
    { period: '2026-11-30', bytes_total: 115292150784 },
    { period: '2026-12-01', bytes_total: 128849018880 },
  ],
  weekly: [
    { period: '2026-W44', bytes_total: 644245094400 },
    { period: '2026-W45', bytes_total: 697932185600 },
    { period: '2026-W46', bytes_total: 612032839680 },
    { period: '2026-W47', bytes_total: 751619276800 },
    { period: '2026-W48', bytes_total: 805306368000 },
    { period: '2026-W49', bytes_total: 734003200000 },
  ],
  monthly: [
    { period: '2026-06', bytes_total: 2147483648000 },
    { period: '2026-07', bytes_total: 2300875337728 },
    { period: '2026-08', bytes_total: 2469606195200 },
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

/** Per-service usage rows: service 1 is the reference series, others scale. */
function usageRowsFor(serviceId: number): Array<{ period: string; bytes_total: number }> {
  const factor = [1, 0.65, 2.4, 1.1, 0.25, 1.8][serviceId - 1] ?? 1
  return series.daily.map((row) => ({
    period: row.period,
    bytes_total: Math.round(row.bytes_total * factor),
  }))
}

const nfsenSources = [
  { id: 1, name: 'lab-src-01', flow_version: 'v9', is_active: true, collector: '127.0.0.1:2055' },
  { id: 2, name: 'lab-src-02', flow_version: 'v9', is_active: true, collector: '127.0.0.1:2056' },
  { id: 3, name: 'edge-src-01', flow_version: 'v5', is_active: true, collector: '10.200.0.20:2055' },
]
const templates = [
  { id: 1, name: 'AUTODS-THROTTLE', purpose: 'quota throttle', version: 1, status: 'approved' },
  { id: 2, name: 'AUTODS-SUSPEND', purpose: 'quota suspend', version: 2, status: 'approved' },
  { id: 3, name: 'AUTODS-RESUME', purpose: 'quota resume', version: 1, status: 'approved' },
  { id: 4, name: 'AUTODS-NOTIFY', purpose: 'quota notice', version: 3, status: 'draft' },
]
const policies = [
  { id: 1, name: 'Quota-80', action: 'throttle', quota_percent_trigger: 80, is_active: true },
  { id: 2, name: 'Quota-95', action: 'throttle', quota_percent_trigger: 95, is_active: true },
  { id: 3, name: 'Quota-100', action: 'suspend', quota_percent_trigger: 100, is_active: true },
  { id: 4, name: 'Night-Window', action: 'notify', quota_percent_trigger: 50, is_active: false },
]

const devices = [
  { id: 1, hostname: 'srv-01', role: 'router', address: '10.200.0.11', status: 'active' },
  { id: 2, hostname: 'sw-01', role: 'switch', address: '10.200.0.12', status: 'active' },
  { id: 3, hostname: 'ilo-01', role: 'ilo', address: '10.200.0.13', status: 'suspended' },
  { id: 4, hostname: 'fw-01', role: 'firewall', address: '10.200.0.14', status: 'active' },
  { id: 5, hostname: 'srv-02', role: 'router', address: '10.200.0.15', status: 'active' },
  { id: 6, hostname: 'mon-01', role: 'monitor', address: '10.200.0.16', status: 'active' },
]

const admins = [
  { id: 1, username: 'admin', role: 'super_admin', is_active: true },
  { id: 2, username: 'ops', role: 'operator', is_active: true },
  { id: 3, username: 'viewer', role: 'viewer', is_active: false },
  { id: 4, username: 'billing', role: 'operator', is_active: true },
  { id: 5, username: 'auditor', role: 'viewer', is_active: true },
]

const auditLogs = [
  { id: 1, actor: 'admin', action: 'login', target: 'console', created_at: '2026-11-24T09:00:00Z' },
  { id: 2, actor: 'admin', action: 'policy_toggle', target: 'Quota-80', created_at: '2026-11-24T09:12:00Z' },
  { id: 3, actor: 'ops', action: 'dry_run', target: 'AUTODS-THROTTLE', created_at: '2026-11-24T10:05:00Z' },
  { id: 4, actor: 'ops', action: 'login', target: 'console', created_at: '2026-11-25T08:41:00Z' },
  { id: 5, actor: 'admin', action: 'service_create', target: 'ADS-SRV-2026-000006', created_at: '2026-11-25T09:20:00Z' },
  { id: 6, actor: 'admin', action: 'template_approve', target: 'AUTODS-SUSPEND', created_at: '2026-11-25T10:02:00Z' },
  { id: 7, actor: 'billing', action: 'policy_create', target: 'Night-Window', created_at: '2026-11-26T13:15:00Z' },
  { id: 8, actor: 'ops', action: 'notification_send', target: 'quota 95% reached', created_at: '2026-11-26T14:40:00Z' },
  { id: 9, actor: 'admin', action: 'settings_update', target: 'alert_thresholds', created_at: '2026-11-27T11:00:00Z' },
  { id: 10, actor: 'ops', action: 'logout', target: 'console', created_at: '2026-11-27T17:30:00Z' },
]

const systemLogs = [
  { id: 1, level: 'info', message: 'usage collection finished', created_at: '2026-11-24T00:05:00Z' },
  { id: 2, level: 'warning', message: 'nfsen source lab-src-01 slow response', created_at: '2026-11-24T01:20:00Z' },
  { id: 3, level: 'error', message: 'notification retry 2/6 for alert 2', created_at: '2026-11-24T02:40:00Z' },
  { id: 4, level: 'info', message: 'daily rollup finished for 6 services', created_at: '2026-11-25T00:05:00Z' },
  { id: 5, level: 'info', message: 'policy Quota-95 evaluated: 1 match', created_at: '2026-11-25T00:12:00Z' },
  { id: 6, level: 'warning', message: 'nfsen source edge-src-01 missed 2 windows', created_at: '2026-11-25T03:10:00Z' },
  { id: 7, level: 'error', message: 'command template AUTODS-NOTIFY dry-run failed validation', created_at: '2026-11-26T09:44:00Z' },
  { id: 8, level: 'info', message: 'backup completed, 30 day retention applied', created_at: '2026-11-26T04:00:00Z' },
  { id: 9, level: 'warning', message: 'service ADS-SRV-2026-000004 reached 100% quota', created_at: '2026-11-26T09:05:00Z' },
  { id: 10, level: 'info', message: 'weekly rollup finished for 6 services', created_at: '2026-11-27T00:05:00Z' },
]

const notificationChannels = [
  { id: 1, kind: 'email', is_active: true },
  { id: 2, kind: 'telegram', is_active: true },
  { id: 3, kind: 'sms', is_active: false },
  { id: 4, kind: 'webhook', is_active: true },
]

const notificationHistory = [
  { id: 1, channel: 'email', subject: 'quota 80% reached', status: 'sent', created_at: '2026-11-21T10:00:00Z' },
  { id: 2, channel: 'telegram', subject: 'quota 80% reached', status: 'sent', created_at: '2026-11-21T10:01:00Z' },
  { id: 3, channel: 'sms', subject: 'quota 95% reached', status: 'failed', created_at: '2026-11-22T08:30:00Z' },
  { id: 4, channel: 'webhook', subject: 'quota 90% reached', status: 'sent', created_at: '2026-11-22T08:15:00Z' },
  { id: 5, channel: 'email', subject: 'quota 95% reached', status: 'sent', created_at: '2026-11-23T14:40:00Z' },
  { id: 6, channel: 'telegram', subject: 'quota 100% reached', status: 'sent', created_at: '2026-11-24T09:05:00Z' },
  { id: 7, channel: 'sms', subject: 'quota 100% reached', status: 'failed', created_at: '2026-11-24T09:06:00Z' },
  { id: 8, channel: 'email', subject: 'weekly usage report', status: 'sent', created_at: '2026-11-25T08:00:00Z' },
]

const topConsumers = [
  { public_id: 'ADS-SRV-2026-000003', bytes_total: 5222680231936 },
  { public_id: 'ADS-SRV-2026-000006', bytes_total: 601295421440 },
  { public_id: 'ADS-SRV-2026-000001', bytes_total: 329853488332 },
  { public_id: 'ADS-SRV-2026-000004', bytes_total: 219902325555 },
  { public_id: 'ADS-SRV-2026-000002', bytes_total: 214748364800 },
]

const settings = {
  site_name: 'AutoDS',
  default_quota_gb: 1024,
  alert_thresholds: '50,80,90,95,100',
  language: 'fa',
  retention_days: 90,
  session_timeout_minutes: 60,
}

export function mockGet(path: string): unknown {
  const [clean, queryString] = path.split('?')
  const query = new URLSearchParams(queryString || '')
  // Specific write/dry-run actions first: the generic list branches below
  // would otherwise swallow them (e.g. '/nfsen-sources/create' contains
  // '/nfsen-sources').
  if (clean.includes('/nfsen-sources/create')) {
    return { status: 'ok', source: { id: 4, name: 'demo-src-04', flow_version: 'v9', is_active: true, collector: '127.0.0.1:2057' } }
  }
  if (clean.match(/\/nfsen-sources\/\d+\/toggle/)) {
    return { status: 'ok', is_active: false }
  }
  if (clean.match(/\/command-templates\/\d+\/versions\/\d+\/dry-run/)) {
    return {
      rendered_text: '# Mock dry run — no real command is executed\n'
        + 'tc class change dev demo-iface parent 1: classid 1:10 htb rate 10mbit ceil 10mbit\n'
        + '# template AUTODS-THROTTLE v1, target ADS-SRV-2026-000001 (mock)',
    }
  }
  if (clean.match(/\/policies\/\d+\/toggle/)) {
    return { status: 'ok', is_active: false }
  }
  if (clean.includes('/usage/dashboard')) {
    return { service: { id: 1, public_id: summary.public_id }, summary, charts: series, alerts }
  }
  if (clean.includes('/usage/summary')) return summary
  if (clean.includes('/usage/alerts')) return { alerts }
  if (clean.includes('/usage/series')) {
    return { rows: seriesFor(query.get('granularity') || 'daily') }
  }
  if (clean.match(/\/services\/\d+\/usage/)) {
    const id = Number(clean.split('/')[2])
    return { rows: usageRowsFor(id) }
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
  // Defensive fallback: every path the pages call is covered above, but an
  // unknown path must never hand a page `undefined` for a list it maps over.
  // Return empty shapes for every list key instead of crashing the page.
  return {
    status: 'ok',
    rows: [], services: [], alerts: [], sources: [], templates: [],
    policies: [], devices: [], admins: [], logs: [], history: [], channels: [],
  }
}
