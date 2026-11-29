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

const series = {
  daily: [
    { period: '2026-11-18', bytes_total: 107374182400 },
    { period: '2026-11-19', bytes_total: 118111600640 },
    { period: '2026-11-20', bytes_total: 96636764160 },
  ],
  weekly: [{ period: '2026-W47', bytes_total: 322122547200 }],
  monthly: [{ period: '2026-11', bytes_total: 329853488332 }],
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

export function mockGet(path: string): unknown {
  const clean = path.split('?')[0]
  if (clean.includes('/usage/dashboard')) {
    return { service: { id: 1, public_id: summary.public_id }, summary, charts: series, alerts }
  }
  if (clean.includes('/usage/summary')) return summary
  if (clean.includes('/usage/alerts')) return { alerts }
  if (clean.includes('/usage/series')) return { rows: series.daily }
  if (clean.includes('/services')) return { services }
  if (clean.includes('/nfsen-sources')) return { sources: nfsenSources }
  if (clean.includes('/command-templates')) return { templates }
  if (clean.includes('/policies')) return { policies }
  if (clean.includes('/reports')) return { rows: series.daily }
  if (clean.includes('/auth/login')) return { status: 'ok', token: 'mock-token' }
  if (clean.includes('/auth/register')) return { status: 'ok', detail: 'request recorded' }
  return {}
}
