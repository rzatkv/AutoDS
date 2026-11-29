// Mock data — single source of truth for every mock number in the app.
//
// Headline totals (the dashboard summary IS the aggregate total):
//   total quota 1024 GiB = 1,099,511,627,776 bytes
//   total used   307.2 GiB =   329,853,488,332 bytes  (30.0%)
// Per-service used_bytes sum EXACTLY to the headline total (the last
// service takes the integer rounding remainder). Service quotas sum
// EXACTLY to the headline quota (320+256+128+40+32+248 = 1024 GiB).
//
// The daily/weekly/monthly series are per-day FLOW series (bytes moved
// that day), while used_bytes is cumulative quota consumption — the two
// are not summed against each other (same model as the live layer in
// src/live/liveMock.ts, which seeds from here). They reconcile through
// the derived views: peak-analysis is the max point of the daily series,
// top-consumers are the services sorted by used_bytes, and every alert
// threshold is one the named service has actually crossed (used% >=
// threshold). No contradictory numbers anywhere: change a service here
// and the summary, top consumers and alerts follow.
import { formatBytes } from './i18n'

export { formatBytes }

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

const GIB = 1024 ** 3
const gib = (value: number): number => Math.round(value * GIB)

/** Headline total quota: 1024 GiB. */
export const TOTAL_QUOTA_BYTES = gib(1024)
/** Headline total used: 307.2 GiB (30.0% of the quota). */
export const TOTAL_USED_BYTES = 329853488332
export const TOTAL_REMAINING_BYTES = TOTAL_QUOTA_BYTES - TOTAL_USED_BYTES

/** Aggregate usage summary — the headline total, not one service. */
const summary: UsageSummary = {
  service_id: 0,
  public_id: 'ALL',
  quota_bytes: TOTAL_QUOTA_BYTES,
  used_bytes: TOTAL_USED_BYTES,
  remaining_bytes: TOTAL_REMAINING_BYTES,
  used_percent: 30,
  is_incomplete: false,
}

// Quotas sum to 1024 GiB; used sums exactly to TOTAL_USED_BYTES
// (service 6 takes the integer rounding remainder, so the sum is exact).
// Headroom rule (the live simulation scales every service's used_bytes
// up when the aggregate approaches a threshold, and clamps each service
// at its own quota): every quota is at least ~1.66x its service's used,
// so the 49.9%-of-quota scaling in the live tests never clamps.
const SERVICE_QUOTA_GIB = [256, 192, 128, 80, 48, 320]
const SERVICE_USED_GIB = [80, 48, 64, 40, 24]
const SERVICE_USED_BYTES: number[] = (() => {
  const first = SERVICE_USED_GIB.map(gib)
  const remainder = TOTAL_USED_BYTES - first.reduce((a, b) => a + b, 0)
  return [...first, remainder]
})()

const services: ServiceItem[] = [
  { id: 1, public_id: 'ADS-SRV-2026-000001', status: 'active', package: 'DS-PRO-256', monthly_quota_bytes: gib(SERVICE_QUOTA_GIB[0]), customer: 'demo-customer-01', used_bytes: SERVICE_USED_BYTES[0] },
  { id: 2, public_id: 'ADS-SRV-2026-000002', status: 'suspended', package: 'DS-PRO-192', monthly_quota_bytes: gib(SERVICE_QUOTA_GIB[1]), customer: 'demo-customer-02', used_bytes: SERVICE_USED_BYTES[1] },
  { id: 3, public_id: 'ADS-SRV-2026-000003', status: 'active', package: 'DS-PRO-128', monthly_quota_bytes: gib(SERVICE_QUOTA_GIB[2]), customer: 'demo-customer-03', used_bytes: SERVICE_USED_BYTES[2] },
  { id: 4, public_id: 'ADS-SRV-2026-000004', status: 'active', package: 'DS-STD-80', monthly_quota_bytes: gib(SERVICE_QUOTA_GIB[3]), customer: 'demo-customer-04', used_bytes: SERVICE_USED_BYTES[3] },
  { id: 5, public_id: 'ADS-SRV-2026-000005', status: 'suspended', package: 'DS-LITE-48', monthly_quota_bytes: gib(SERVICE_QUOTA_GIB[4]), customer: 'demo-customer-05', used_bytes: SERVICE_USED_BYTES[4] },
  { id: 6, public_id: 'ADS-SRV-2026-000006', status: 'active', package: 'DS-PRO-320', monthly_quota_bytes: gib(SERVICE_QUOTA_GIB[5]), customer: 'demo-customer-06', used_bytes: SERVICE_USED_BYTES[5] },
]

/** Used percent per service, derived from quota and used (single source). */
export function usedPercentOf(service: ServiceItem): number {
  if (!service.monthly_quota_bytes) return 0
  return Math.round(((service.used_bytes ?? 0) / service.monthly_quota_bytes) * 1000) / 10
}

// Alerts: only thresholds the named service has actually crossed.
// Used%: svc1 31.2, svc2 25.0, svc3 50.0, svc4 50.0, svc5 50.0, svc6 16.0.
const alerts: Alert[] = [
  { id: 1, threshold_percent: 50, severity: 'info', triggered_at: '2026-11-20T10:00:00Z', service_public_id: 'ADS-SRV-2026-000003' },
  { id: 2, threshold_percent: 50, severity: 'info', triggered_at: '2026-11-21T09:00:00Z', service_public_id: 'ADS-SRV-2026-000004' },
  { id: 3, threshold_percent: 50, severity: 'info', triggered_at: '2026-11-24T11:30:00Z', service_public_id: 'ADS-SRV-2026-000005' },
]

export type SeriesGranularity = 'daily' | 'weekly' | 'monthly'

// Each granularity has its own distinct series: different periods and totals,
// so switching granularity visibly changes the data. Daily is a per-day
// FLOW series (see the header note); weekly/monthly are longer-horizon
// flow aggregates on the same scale (~100 GiB/day, ~700 GiB/week).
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

/** Peak analysis: the largest point of the daily flow series. */
export function peakAnalysis(): { peak_period: string; peak_bytes: number } {
  const peak = series.daily.reduce((best, point) =>
    point.bytes_total > best.bytes_total ? point : best, series.daily[0])
  return { peak_period: peak.period, peak_bytes: peak.bytes_total }
}

/** Top consumers: every service ordered by used_bytes, descending. */
export function topConsumers(): Array<{ public_id: string; bytes_total: number }> {
  return [...services]
    .sort((a, b) => (b.used_bytes ?? 0) - (a.used_bytes ?? 0))
    .map((service) => ({ public_id: service.public_id, bytes_total: service.used_bytes ?? 0 }))
}

/** Per-service usage rows: service 1 is the reference series, others scale. */
function usageRowsFor(serviceId: number): Array<{ period: string; bytes_total: number }> {
  const factor = [1, 0.65, 2.4, 1.1, 0.25, 1.8][serviceId - 1] ?? 1
  return series.daily.map((row) => ({
    period: row.period,
    bytes_total: Math.round(row.bytes_total * factor),
  }))
}

// NfSen sources: per-source traffic shares of the headline total used
// (128.0 + 102.4 + 76.8 GiB = 307.2 GiB; the last takes the remainder).
const NFSEN_TRAFFIC_GIB = [128.0, 102.4]
const NFSEN_TRAFFIC_BYTES: number[] = (() => {
  const first = NFSEN_TRAFFIC_GIB.map(gib)
  return [...first, TOTAL_USED_BYTES - first.reduce((a, b) => a + b, 0)]
})()

const nfsenSources = [
  { id: 1, name: 'lab-src-01', flow_version: 'v9', is_active: true, collector: '127.0.0.1:2055', bytes_total: NFSEN_TRAFFIC_BYTES[0] },
  { id: 2, name: 'lab-src-02', flow_version: 'v9', is_active: true, collector: '127.0.0.1:2056', bytes_total: NFSEN_TRAFFIC_BYTES[1] },
  { id: 3, name: 'edge-src-01', flow_version: 'v5', is_active: true, collector: '10.200.0.20:2055', bytes_total: NFSEN_TRAFFIC_BYTES[2] },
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
  { id: 8, actor: 'ops', action: 'notification_send', target: 'quota 50% reached', created_at: '2026-11-26T14:40:00Z' },
  { id: 9, actor: 'admin', action: 'settings_update', target: 'alert_thresholds', created_at: '2026-11-27T11:00:00Z' },
  { id: 10, actor: 'ops', action: 'logout', target: 'console', created_at: '2026-11-27T17:30:00Z' },
]

const systemLogs = [
  { id: 1, level: 'info', message: 'usage collection finished', created_at: '2026-11-24T00:05:00Z' },
  { id: 2, level: 'warning', message: 'nfsen source lab-src-01 slow response', created_at: '2026-11-24T01:20:00Z' },
  { id: 3, level: 'error', message: 'notification retry 2/6 for alert 2', created_at: '2026-11-24T02:40:00Z' },
  { id: 4, level: 'info', message: 'daily rollup finished for 6 services', created_at: '2026-11-25T00:05:00Z' },
  { id: 5, level: 'info', message: 'policy Quota-50 evaluated: 3 matches', created_at: '2026-11-25T00:12:00Z' },
  { id: 6, level: 'warning', message: 'nfsen source edge-src-01 missed 2 windows', created_at: '2026-11-25T03:10:00Z' },
  { id: 7, level: 'error', message: 'command template AUTODS-NOTIFY dry-run failed validation', created_at: '2026-11-26T09:44:00Z' },
  { id: 8, level: 'info', message: 'backup completed, 30 day retention applied', created_at: '2026-11-26T04:00:00Z' },
  { id: 9, level: 'warning', message: 'service ADS-SRV-2026-000004 reached 50% quota', created_at: '2026-11-26T09:05:00Z' },
  { id: 10, level: 'info', message: 'weekly rollup finished for 6 services', created_at: '2026-11-27T00:05:00Z' },
]

const notificationChannels = [
  { id: 1, kind: 'email', is_active: true },
  { id: 2, kind: 'telegram', is_active: true },
  { id: 3, kind: 'sms', is_active: false },
  { id: 4, kind: 'webhook', is_active: true },
]

const notificationHistory = [
  { id: 1, channel: 'email', subject: 'quota 50% reached', status: 'sent', created_at: '2026-11-21T10:00:00Z' },
  { id: 2, channel: 'telegram', subject: 'quota 50% reached', status: 'sent', created_at: '2026-11-21T10:01:00Z' },
  { id: 3, channel: 'sms', subject: 'quota 50% reached', status: 'failed', created_at: '2026-11-22T08:30:00Z' },
  { id: 4, channel: 'webhook', subject: 'quota 50% reached', status: 'sent', created_at: '2026-11-22T08:15:00Z' },
  { id: 5, channel: 'email', subject: 'quota 50% reached', status: 'sent', created_at: '2026-11-23T14:40:00Z' },
  { id: 6, channel: 'telegram', subject: 'quota 50% reached', status: 'sent', created_at: '2026-11-24T09:05:00Z' },
  { id: 7, channel: 'sms', subject: 'quota 50% reached', status: 'failed', created_at: '2026-11-24T09:06:00Z' },
  { id: 8, channel: 'email', subject: 'weekly usage report', status: 'sent', created_at: '2026-11-25T08:00:00Z' },
]

const settings = {
  site_name: 'AutoDS',
  default_quota_gb: 1024,
  alert_thresholds: '50,80,90,95,100',
  language: 'fa',
  retention_days: 90,
  session_timeout_minutes: 60,
}

// ---------- demo 2FA state (mock only) ----------
// The demo account has 2FA OFF by default, so the demo login stays
// code-free. Turning it on in Profile (demo) flips this module state;
// the demo login then asks for a code, like the real flow. Any 6-digit
// code is accepted in the mock; the real validation is backend-tested.
const DEMO_TOTP_SECRET = 'JBSWY3DPEHPK3PXP' // classic demo secret, mock only
const DEMO_TOTP_URI =
  `otpauth://totp/AutoDS:demo%40autods.local?secret=${DEMO_TOTP_SECRET}&issuer=AutoDS&algorithm=SHA1&digits=6&period=30`
let mockTwoFaOn = false
let mockRecoveryCodes: string[] = []
let mockRegenCount = 0

function demoRecoveryCodes(): string[] {
  // Deterministic 10-digit demo codes; regenerate rotates the set.
  return Array.from({ length: 8 }, (_, i) => String(1000000000 + mockRegenCount * 8 + i))
}

/** Demo-mode 2FA state, for the demo login branch. */
export function mockTwoFaEnabled(): boolean {
  return mockTwoFaOn
}

/** Reset demo 2FA state (tests only). */
export function resetMockTwoFa(): void {
  mockTwoFaOn = false
  mockRecoveryCodes = []
  mockRegenCount = 0
}

// Demo password: session-local, changed by the demo change-password /
// reset flows. The demo login accepts the published demo password until
// it is changed in the demo Profile — exactly like a real account.
let mockDemoPassword = 'demo1234'
export function demoPassword(): string {
  return mockDemoPassword
}

/** Reset demo password + reset tokens (tests only). */
export function resetMockPassword(): void {
  mockDemoPassword = 'demo1234'
  mockResetTokens = {}
}

// Demo reset tokens: email -> token, single-use (demo only — the real
// backend stores only a hash and never returns the token).
let mockResetTokens: Record<string, string> = {}

// Demo brute-force policy + bans (admin-configurable in Settings).
let mockSecuritySettings = { max_failures: 5, lock_minutes: 15 }
let mockBannedIps: Array<{ ip: string; banned_until: string; reason: string; identifier: string | null; created_at: string }> = []

/** Reset demo security state (tests only). */
export function resetMockSecurity(): void {
  mockSecuritySettings = { max_failures: 5, lock_minutes: 15 }
  mockBannedIps = []
}

/** Seed one banned IP in the demo (tests only). */
export function seedMockBannedIp(ip: string): void {
  mockBannedIps = [{
    ip, banned_until: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
    reason: 'brute_force', identifier: 'demo@autods.local',
    created_at: new Date().toISOString(),
  }]
}

function passwordPolicyError(password: string): string | null {
  if (password.length < 12) return 'password must be at least 12 characters'
  if (/^\d+$/.test(password) || /^[A-Za-z]+$/.test(password)) return 'password must mix letters and digits'
  return null
}

export function mockGet(path: string, body?: unknown): unknown {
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
    return { service: { id: 1, public_id: 'ADS-SRV-2026-000001' }, summary, charts: series, alerts }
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
  if (clean.includes('/reports/top-consumers')) return { rows: topConsumers() }
  if (clean.includes('/reports/peak-analysis')) {
    return peakAnalysis()
  }
  if (clean.includes('/reports')) return { rows: series.daily }
  if (clean.includes('/devices')) return { devices }
  if (clean.includes('/admins')) return { admins }
  if (clean.includes('/audit-logs')) return { logs: auditLogs }
  if (clean.includes('/system-logs')) return { logs: systemLogs }
  if (clean.includes('/notifications/history')) return { history: notificationHistory }
  if (clean.includes('/notifications/channels')) return { channels: notificationChannels }
  if (clean.includes('/auth/security/settings/update')) {
    const b = body as { max_failures?: number; lock_minutes?: number } | undefined
    if (!b || b.max_failures == null || b.lock_minutes == null
      || b.max_failures < 1 || b.max_failures > 100
      || b.lock_minutes < 1 || b.lock_minutes > 1440) throw new Error('invalid settings')
    mockSecuritySettings = { max_failures: b.max_failures, lock_minutes: b.lock_minutes }
    return { ...mockSecuritySettings }
  }
  if (clean.includes('/auth/security/settings')) {
    return { ...mockSecuritySettings }
  }
  if (clean.includes('/auth/security/bans/unban')) {
    const b = body as { ip?: string } | undefined
    mockBannedIps = mockBannedIps.filter((x) => x.ip !== b?.ip)
    return { status: 'ok' }
  }
  if (clean.includes('/auth/security/bans')) {
    return mockBannedIps
  }
  if (clean.includes('/settings')) return settings
  if (clean.includes('/auth/me')) {
    return {
      id: 1, username: 'demo', email: 'demo@autods.local', full_name: 'Demo',
      totp_enabled: mockTwoFaOn, roles: ['super_admin'], permissions: [],
    }
  }
  if (clean.includes('/auth/2fa/setup')) {
    return { otpauth_uri: DEMO_TOTP_URI, secret: DEMO_TOTP_SECRET }
  }
  if (clean.includes('/auth/2fa/recovery-codes/regenerate')) {
    const code = (body as { code?: string } | undefined)?.code || ''
    if (!mockTwoFaOn) throw new Error('2fa not enabled')
    if (!/^\d{6}$/.test(code)) throw new Error('invalid code')
    mockRegenCount += 1
    mockRecoveryCodes = demoRecoveryCodes()
    return { status: 'ok', recovery_codes: mockRecoveryCodes }
  }
  if (clean.includes('/auth/2fa/verify')) {
    const code = (body as { code?: string } | undefined)?.code || ''
    if (!/^\d{6}$/.test(code)) throw new Error('invalid code')
    mockTwoFaOn = true
    mockRecoveryCodes = demoRecoveryCodes()
    return { status: 'ok', recovery_codes: mockRecoveryCodes }
  }
  if (clean.includes('/auth/2fa/disable')) {
    const b = body as { password?: string; code?: string } | undefined
    if (!b?.password || !/^\d{6}$/.test(b.code || '')) throw new Error('invalid code')
    mockTwoFaOn = false
    mockRecoveryCodes = []
    return { status: 'ok' }
  }
  if (clean.includes('/auth/2fa/login-verify')) {
    const b = body as { code?: string; recovery_code?: string } | undefined
    if (b?.recovery_code) {
      if (!mockRecoveryCodes.includes(b.recovery_code)) throw new Error('invalid recovery code')
      mockRecoveryCodes = mockRecoveryCodes.filter((c) => c !== b.recovery_code)
      return { status: 'ok', token: 'mock-token' }
    }
    if (!/^\d{6}$/.test(b?.code || '')) throw new Error('invalid code')
    return { status: 'ok', token: 'mock-token' }
  }
  if (clean.includes('/auth/change-password')) {
    const b = body as { current_password?: string; new_password?: string } | undefined
    if (b?.current_password !== mockDemoPassword) throw new Error('current password wrong')
    const err = passwordPolicyError(b?.new_password || '')
    if (err) throw new Error(err)
    mockDemoPassword = b!.new_password!
    return { status: 'ok' }
  }
  if (clean.includes('/auth/password/forgot')) {
    const b = body as { email?: string } | undefined
    const email = (b?.email || '').trim().toLowerCase()
    // Demo: only the demo account exists. The response never reveals
    // that; the demo_token field is demo-only surfacing (no real email
    // is sent in the demo) so the flow stays testable without email.
    if (email === 'demo@autods.local') {
      mockResetTokens[email] = 'demo-reset-token-1'
    }
    return {
      detail: 'If an account exists for this email, a reset link has been sent.',
      demo_token: email === 'demo@autods.local' ? mockResetTokens[email] : undefined,
    }
  }
  if (clean.includes('/auth/password/reset')) {
    const b = body as { token?: string; new_password?: string } | undefined
    const entry = Object.entries(mockResetTokens).find(([, tok]) => tok === b?.token)
    if (!entry) throw new Error('invalid or expired token')
    const err = passwordPolicyError(b?.new_password || '')
    if (err) throw new Error(err)
    delete mockResetTokens[entry[0]]
    mockDemoPassword = b!.new_password!
    return { status: 'ok' }
  }
  if (clean.includes('/auth/login')) return { status: 'ok', token: 'mock-token' }
  // Defensive fallback: every path the pages call is covered above, but an
  // unknown path must never hand a page `undefined` for a list it maps over.
  // Return empty shapes for every list key instead of crashing the page.
  return {
    status: 'ok',
    rows: [], services: [], alerts: [], sources: [], templates: [],
    policies: [], devices: [], admins: [], logs: [], history: [], channels: [],
  }
}
