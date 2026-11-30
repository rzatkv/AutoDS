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
import { formatBytes, strings } from './i18n'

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
  id: number | string
  public_id: string
  status: string
  package: string
  monthly_quota_bytes: number
  customer?: string
  /** WHMCS client id (backend rows carry this instead of a name). */
  client_id?: number | null
  used_bytes?: number
  /** 'manual' for admin-created services, 'whmcs' for WHMCS services. */
  origin?: string
  /** Fallback for the same value when the backend names it `source`. */
  source?: string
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
  { id: 1, public_id: 'ADS-SRV-2026-000001', status: 'active', package: 'DS-PRO-256', monthly_quota_bytes: gib(SERVICE_QUOTA_GIB[0]), customer: 'demo-customer-01', used_bytes: SERVICE_USED_BYTES[0], origin: 'whmcs' },
  { id: 2, public_id: 'ADS-SRV-2026-000002', status: 'suspended', package: 'DS-PRO-192', monthly_quota_bytes: gib(SERVICE_QUOTA_GIB[1]), customer: 'demo-customer-02', used_bytes: SERVICE_USED_BYTES[1], origin: 'whmcs' },
  { id: 3, public_id: 'ADS-SRV-2026-000003', status: 'active', package: 'DS-PRO-128', monthly_quota_bytes: gib(SERVICE_QUOTA_GIB[2]), customer: 'demo-customer-03', used_bytes: SERVICE_USED_BYTES[2], origin: 'whmcs' },
  { id: 4, public_id: 'ADS-SRV-2026-000004', status: 'active', package: 'DS-STD-80', monthly_quota_bytes: gib(SERVICE_QUOTA_GIB[3]), customer: 'demo-customer-04', used_bytes: SERVICE_USED_BYTES[3], origin: 'whmcs' },
  { id: 5, public_id: 'ADS-SRV-2026-000005', status: 'suspended', package: 'DS-LITE-48', monthly_quota_bytes: gib(SERVICE_QUOTA_GIB[4]), customer: 'demo-customer-05', used_bytes: SERVICE_USED_BYTES[4], origin: 'whmcs' },
  { id: 6, public_id: 'ADS-SRV-2026-000006', status: 'active', package: 'DS-PRO-320', monthly_quota_bytes: gib(SERVICE_QUOTA_GIB[5]), customer: 'demo-customer-06', used_bytes: SERVICE_USED_BYTES[5], origin: 'whmcs' },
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

let nfsenSources = [
  { id: 1, name: 'lab-src-01', flow_version: 'v9', is_active: true, collector: '127.0.0.1:2055', bytes_total: NFSEN_TRAFFIC_BYTES[0], connection_type: 'NetFlow' },
  { id: 2, name: 'lab-src-02', flow_version: 'v9', is_active: true, collector: '127.0.0.1:2056', bytes_total: NFSEN_TRAFFIC_BYTES[1], connection_type: 'NetFlow' },
  { id: 3, name: 'edge-src-01', flow_version: 'v5', is_active: true, collector: '10.200.0.20:2055', bytes_total: NFSEN_TRAFFIC_BYTES[2], connection_type: 'NetFlow' },
]
let nextSourceId = 4
// Shell templates, one per device model + action (dedup-ux round §9):
// `model`/`action`/`enabled`/`content` are the new contract; the old
// fields (name/purpose/version/status/device_type/variables) are kept
// so existing views/tests keep working.
export type CommandTemplate = {
  id: number; name: string; purpose: string; version: number; status: string
  device_type: string; variables: string
  model: string; action: string; enabled: boolean; content: string
}
let templates: CommandTemplate[] = [
  { id: 1, name: 'AUTODS-THROTTLE', purpose: 'quota throttle', version: 1, status: 'approved', device_type: 'cisco_ios', variables: 'service_id, quota_bytes', model: 'cisco_ios', action: 'throttle', enabled: true, content: 'tc class change dev {iface} parent 1: classid 1:10 htb rate 10mbit ceil 10mbit # service {service_id}' },
  { id: 2, name: 'AUTODS-SUSPEND', purpose: 'quota suspend', version: 2, status: 'approved', device_type: 'cisco_ios', variables: 'service_id', model: 'cisco_ios', action: 'suspend', enabled: true, content: 'tc qdisc add dev {iface} root netem loss 100% # service {service_id}' },
  { id: 3, name: 'AUTODS-RESUME', purpose: 'quota resume', version: 1, status: 'approved', device_type: 'cisco_ios', variables: 'service_id', model: 'cisco_ios', action: 'resume', enabled: true, content: 'tc qdisc del dev {iface} root # service {service_id}' },
  { id: 4, name: 'AUTODS-NOTIFY', purpose: 'quota notice', version: 3, status: 'draft', device_type: 'cisco_ios', variables: 'service_id, quota_percent', model: 'cisco_ios', action: 'notify', enabled: false, content: 'echo "quota {quota_percent}% reached" # service {service_id}' },
]
let nextTemplateId = 5
// Shell execution log (mock): dry-run + executed template runs, newest first.
const shellExecutions = [
  { id: 1, template: 'AUTODS-THROTTLE', device: 'rtr-edge-01', service: 'ADS-SRV-2026-000003', mode: 'dry_run', status: 'ok', created_at: '2026-11-26T09:44:00Z' },
  { id: 2, template: 'AUTODS-SUSPEND', device: 'rtr-edge-01', service: 'ADS-SRV-2026-000002', mode: 'execute', status: 'ok', created_at: '2026-11-25T10:02:00Z' },
  { id: 3, template: 'AUTODS-NOTIFY', device: 'rtr-core-01', service: 'ADS-SRV-2026-000004', mode: 'dry_run', status: 'failed', created_at: '2026-11-26T09:45:00Z' },
]
const policies = [
  { id: 1, name: 'Quota-80', action: 'throttle', quota_percent_trigger: 80, is_active: true },
  { id: 2, name: 'Quota-95', action: 'throttle', quota_percent_trigger: 95, is_active: true },
  { id: 3, name: 'Quota-100', action: 'suspend', quota_percent_trigger: 100, is_active: true },
  { id: 4, name: 'Night-Window', action: 'notify', quota_percent_trigger: 50, is_active: false },
]

let devices = [
  { id: 1, hostname: 'srv-01', role: 'router', address: '10.200.0.11', status: 'active' },
  { id: 2, hostname: 'sw-01', role: 'switch', address: '10.200.0.12', status: 'active' },
  { id: 3, hostname: 'ilo-01', role: 'ilo', address: '10.200.0.13', status: 'suspended' },
  { id: 4, hostname: 'fw-01', role: 'firewall', address: '10.200.0.14', status: 'active' },
  { id: 5, hostname: 'srv-02', role: 'router', address: '10.200.0.15', status: 'active' },
  { id: 6, hostname: 'mon-01', role: 'monitor', address: '10.200.0.16', status: 'active' },
]
let nextDeviceId = 7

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

// ---------- round: customers, groups, routers, email/site (mock only) ----------
// Customers are derived from the services above (WHMCS is the source of
// truth in production; the demo shows one customer per service). Quotas
// and used bytes follow the same single-source totals as the services.
const customers = [
  { id: 1, whmcs_client_id: 810001, display_name: 'Demo Customer 01', email: 'customer01@example.test', status: 'active' },
  { id: 2, whmcs_client_id: 810002, display_name: 'Demo Customer 02', email: 'customer02@example.test', status: 'suspended' },
  { id: 3, whmcs_client_id: 810003, display_name: 'Demo Customer 03', email: 'customer03@example.test', status: 'active' },
  { id: 4, whmcs_client_id: 810004, display_name: 'Demo Customer 04', email: 'customer04@example.test', status: 'active' },
  { id: 5, whmcs_client_id: 810005, display_name: 'Demo Customer 05', email: 'customer05@example.test', status: 'suspended' },
  { id: 6, whmcs_client_id: 810006, display_name: 'Demo Customer 06', email: 'customer06@example.test', status: 'active' },
]

function customerRow(customer: (typeof customers)[number]) {
  const owned = services.filter((s) => s.customer === `demo-customer-0${customer.id}`)
  const totalQuota = owned.reduce((sum, s) => sum + s.monthly_quota_bytes, 0)
  const used = owned.reduce((sum, s) => sum + (s.used_bytes ?? 0), 0)
  return {
    ...customer,
    service_count: owned.length,
    total_quota_bytes: totalQuota,
    used_bytes: used,
    used_percent: totalQuota ? Math.round((used / totalQuota) * 1000) / 10 : 0,
  }
}

function customerDetail(customer: (typeof customers)[number]) {
  const owned = services.filter((s) => s.customer === `demo-customer-0${customer.id}`)
  return {
    ...customerRow(customer),
    services: owned.map((s) => ({
      public_id: s.public_id, package: s.package, status: s.status,
      monthly_quota_bytes: s.monthly_quota_bytes, used_bytes: s.used_bytes ?? 0,
      used_percent: usedPercentOf(s), service_group: groupNameForService(Number(s.id)),
    })),
  }
}

// Service groups (mock): one group per service at most; a group's
// default policy is the fallback for members without their own action.
type MockGroup = { id: number; name: string; description: string; default_policy_id: number | null; member_ids: number[] }
let mockGroups: MockGroup[] = [
  { id: 1, name: 'Group-A', description: 'High-traffic services', default_policy_id: 3, member_ids: [1, 3] },
  { id: 2, name: 'Group-B', description: 'Standard services', default_policy_id: null, member_ids: [2] },
]
let nextGroupId = 3

function groupNameForService(serviceId: number): string | null {
  return mockGroups.find((g) => g.member_ids.includes(serviceId))?.name ?? null
}

function groupRow(group: MockGroup) {
  const policy = policies.find((p) => p.id === group.default_policy_id)
  return {
    id: group.id, name: group.name, description: group.description,
    default_policy_id: group.default_policy_id,
    default_policy_name: policy ? policy.name : null,
    member_count: group.member_ids.length, is_active: true,
    created_at: '2026-11-29T00:00:00Z', updated_at: '2026-11-29T00:00:00Z',
  }
}

// Policy steps (mock): the ordered exhaustion actions of each policy.
// Kinds: suspend / notify / shell / throttle.
const mockPolicySteps: Record<number, Array<{ id: number; step_order: number; kind: string; channel: string | null; template_version_id: number | null; params: Record<string, unknown> | null; is_active: boolean }>> = {
  1: [
    { id: 1, step_order: 1, kind: 'notify', channel: 'email', template_version_id: null, params: null, is_active: true },
    { id: 2, step_order: 2, kind: 'throttle', channel: null, template_version_id: null, params: null, is_active: true },
  ],
  2: [
    { id: 3, step_order: 1, kind: 'notify', channel: 'telegram', template_version_id: null, params: null, is_active: true },
    { id: 4, step_order: 2, kind: 'throttle', channel: null, template_version_id: null, params: null, is_active: true },
  ],
  3: [
    { id: 5, step_order: 1, kind: 'notify', channel: 'email', template_version_id: null, params: null, is_active: true },
    { id: 6, step_order: 2, kind: 'shell', channel: null, template_version_id: 2, params: null, is_active: true },
    { id: 7, step_order: 3, kind: 'suspend', channel: null, template_version_id: null, params: null, is_active: true },
  ],
  4: [],
}
let nextStepId = 8

// Cisco routers (mock): NetFlow export + SSH *reference* only — no real
// secrets in the demo, like the backend (references, never credentials).
let mockRouters = [
  { id: 1, name: 'rtr-edge-01', mgmt_ip: '10.200.0.11', mgmt_port: 22, device_type: 'cisco_ios', is_active: true, connection_type: 'SSH', router_profile: { model: 'ISR 4331', netflow_version: 'v9', export_destination: '10.200.0.20:2055', sampling_rate: 1, ssh_username_ref: 'netops', ssh_key_ref: 'autods-router-key', notes: 'Edge router' } },
  { id: 2, name: 'rtr-core-01', mgmt_ip: '10.200.0.15', mgmt_port: 22, device_type: 'cisco_ios', is_active: true, connection_type: 'SSH', router_profile: { model: 'ASR 1001-X', netflow_version: 'ipfix', export_destination: '10.200.0.20:2055', sampling_rate: 10, ssh_username_ref: 'netops', ssh_key_ref: 'autods-router-key', notes: 'Core router' } },
]
let nextRouterId = 3
let nextServiceSeq = 7
let nextManualServiceId = 7

// ---------- dedup-ux round: sent-notification log + policy assignments ----------
// Sent notifications (mock): one row per notification actually sent for a
// server to its owner — server, owner, channel (email/sms), time, status.
const sentNotifications = [
  { id: 1, server: 'ADS-SRV-2026-000003', owner: 'customer03@example.test', channel: 'email', time: '2026-11-21T10:00:00Z', status: 'sent' },
  { id: 2, server: 'ADS-SRV-2026-000003', owner: 'customer03@example.test', channel: 'sms', time: '2026-11-21T10:01:00Z', status: 'sent' },
  { id: 3, server: 'ADS-SRV-2026-000004', owner: 'customer04@example.test', channel: 'email', time: '2026-11-22T08:30:00Z', status: 'failed' },
  { id: 4, server: 'ADS-SRV-2026-000004', owner: 'customer04@example.test', channel: 'sms', time: '2026-11-22T08:31:00Z', status: 'sent' },
  { id: 5, server: 'ADS-SRV-2026-000005', owner: 'customer05@example.test', channel: 'email', time: '2026-11-24T09:05:00Z', status: 'sent' },
  { id: 6, server: 'ADS-SRV-2026-000005', owner: 'customer05@example.test', channel: 'sms', time: '2026-11-24T09:06:00Z', status: 'failed' },
  { id: 7, server: 'ADS-SRV-2026-000001', owner: 'customer01@example.test', channel: 'email', time: '2026-11-25T08:00:00Z', status: 'sent' },
  { id: 8, server: 'ADS-SRV-2026-000002', owner: 'customer02@example.test', channel: 'email', time: '2026-11-25T08:05:00Z', status: 'sent' },
]

// Policy assignments (mock): exhaustion action of a policy applied at a
// scope — product_group | service | user_group | user — with scope_id.
type MockPolicyAssignment = { id: number; policy_id: number; scope: string; scope_id: string; action: string }
let mockPolicyAssignments: MockPolicyAssignment[] = [
  { id: 1, policy_id: 3, scope: 'service', scope_id: '3', action: 'suspend' },
]
let nextAssignmentId = 2

/** Shells applicable to a device/source: templates whose model matches
 * the device type (or every template when the type is unknown). */
export function shellsForDevice(deviceType: string | undefined): Array<{ id: number; name: string; model: string; action: string; content: string; enabled: boolean }> {
  const matching = templates.filter((t) => !deviceType || t.model === deviceType || t.device_type === deviceType)
  const rows = (matching.length > 0 ? matching : templates).filter((t) => t.enabled)
  return rows.map((t) => ({ id: t.id, name: t.name, model: t.model, action: t.action, content: t.content, enabled: t.enabled }))
}

// Demo email + site settings (mock only, session-local like the other
// demo settings). No real email is ever sent from the demo.
let mockEmailSettings = {
  smtp_host: '', smtp_port: 587, smtp_username: '', smtp_password_set: false,
  from_address: '', from_name: 'AutoDS', use_tls: true, use_ssl: false,
  timeout_seconds: 30, configured: false,
}
let mockSiteSettings = { panel_domain: 'https://rzatkv.github.io/AutoDS/' }

// Demo roles + permissions (§11), integration settings (§12), managed
// languages (§13) and connected accounts (§18) — mock only, session-local.
// Shapes mirror the real backend (core/api_views_new.py + round2_urls.py):
// roles carry permission CODES; settings GETs return only *_configured
// booleans for secrets, never values. Permission codes mirror the
// backend's with_perm() set.
export const MOCK_PERMISSION_CODES = [
  'admins.manage', 'audit.read', 'nfsen.read', 'nfsen.write',
  'policies.read', 'policies.write', 'reports.read', 'roles.read',
  'roles.write', 'services.read', 'services.write', 'settings.manage',
  'templates.execute', 'templates.read', 'templates.write',
  'usage.read', 'usage.write',
] as const

const mockPermissionsList = MOCK_PERMISSION_CODES.map((code, i) => ({
  id: i + 1, code, description: code,
}))

export type MockRole = {
  id: number
  code: string
  name_en: string
  name_fa: string
  permissions: string[]
}

function seedMockRoles(): MockRole[] {
  return [
    { id: 1, code: 'super_admin', name_en: 'Super Admin', name_fa: 'مدیر ارشد', permissions: [...MOCK_PERMISSION_CODES] },
    { id: 2, code: 'operator', name_en: 'Operator', name_fa: 'اپراتور', permissions: ['services.read', 'services.write', 'usage.read', 'reports.read', 'policies.read', 'templates.read', 'nfsen.read', 'audit.read'] },
    { id: 3, code: 'viewer', name_en: 'Viewer', name_fa: 'بیننده', permissions: ['services.read', 'usage.read', 'reports.read', 'audit.read'] },
  ]
}

let mockRoles: MockRole[] = seedMockRoles()
let nextRoleId = 4

let mockTelegramSettings = { enabled: false, chat_id: '', bot_token_configured: false }
let mockSmsSettings = { enabled: false, provider: '', sender: '', api_key_configured: false }
let mockWebhooksSettings = { enabled: false, url: '', events: [] as string[], secret_configured: false }
let mockSocialLoginSettings = {
  telegram_enabled: false, telegram_bot_username: '', telegram_bot_token_configured: false,
  google_enabled: false, google_client_id: '', google_client_secret_configured: false,
}
let mockCaptchaSettings = {
  enabled: false, provider: 'off', recaptcha_site_key: '', recaptcha_secret_configured: false,
  custom_models: [] as string[],
}
// Widget row cap (user, 2026-11-30): seeded from localStorage so the
// setting survives a demo reload (the in-memory mock otherwise forgets
// it); the PUT branch below keeps both in sync.
function readStoredWidgetRows(): number {
  try {
    const raw = window.localStorage.getItem('autods.widget.rows')
    const n = raw === null ? NaN : Number(raw)
    return Number.isFinite(n) ? Math.min(20, Math.max(1, Math.floor(n))) : 5
  } catch { return 5 }
}
let mockWidgetSettings = { rows_visible: readStoredWidgetRows() }

export type MockLanguage = {
  code: string
  name: string
  direction: 'rtl' | 'ltr'
  strings: Record<string, string>
  is_active: boolean
}

function seedMockLanguages(): MockLanguage[] {
  const fa: Record<string, string> = {}
  const en: Record<string, string> = {}
  for (const [key, value] of Object.entries(strings)) {
    fa[key] = value.fa
    en[key] = value.en
  }
  return [
    { code: 'fa', name: 'فارسی', direction: 'rtl', strings: fa, is_active: true },
    { code: 'en', name: 'English', direction: 'ltr', strings: en, is_active: true },
  ]
}

let mockLanguages: MockLanguage[] = seedMockLanguages()

export type MockConnectedAccount = {
  provider: string
  linked: boolean
  handle: string | null
  linked_at: string | null
}

function seedMockConnectedAccounts(): MockConnectedAccount[] {
  return [
    { provider: 'telegram', linked: false, handle: null, linked_at: null },
    { provider: 'google', linked: false, handle: null, linked_at: null },
  ]
}

let mockConnectedAccounts: MockConnectedAccount[] = seedMockConnectedAccounts()

/** Reset the §11–§13/§18 demo state (tests only). Called by resetMockRound. */
function resetMockSystemState(): void {
  mockRoles = seedMockRoles()
  nextRoleId = 4
  mockTelegramSettings = { enabled: false, chat_id: '', bot_token_configured: false }
  mockSmsSettings = { enabled: false, provider: '', sender: '', api_key_configured: false }
  mockWebhooksSettings = { enabled: false, url: '', events: [], secret_configured: false }
  mockSocialLoginSettings = {
    telegram_enabled: false, telegram_bot_username: '', telegram_bot_token_configured: false,
    google_enabled: false, google_client_id: '', google_client_secret_configured: false,
  }
  mockCaptchaSettings = {
    enabled: false, provider: 'off', recaptcha_site_key: '',
    recaptcha_secret_configured: false, custom_models: [],
  }
  mockWidgetSettings = { rows_visible: 5 }
  try { window.localStorage.removeItem('autods.widget.rows') } catch { /* non-browser */ }
  mockLanguages = seedMockLanguages()
  mockConnectedAccounts = seedMockConnectedAccounts()
}

/** Reset round mock state (tests only). */
export function resetMockRound(): void {
  mockGroups = [
    { id: 1, name: 'Group-A', description: 'High-traffic services', default_policy_id: 3, member_ids: [1, 3] },
    { id: 2, name: 'Group-B', description: 'Standard services', default_policy_id: null, member_ids: [2] },
  ]
  nextGroupId = 3
  mockRouters = [
    { id: 1, name: 'rtr-edge-01', mgmt_ip: '10.200.0.11', mgmt_port: 22, device_type: 'cisco_ios', is_active: true, connection_type: 'SSH', router_profile: { model: 'ISR 4331', netflow_version: 'v9', export_destination: '10.200.0.20:2055', sampling_rate: 1, ssh_username_ref: 'netops', ssh_key_ref: 'autods-router-key', notes: 'Edge router' } },
    { id: 2, name: 'rtr-core-01', mgmt_ip: '10.200.0.15', mgmt_port: 22, device_type: 'cisco_ios', is_active: true, connection_type: 'SSH', router_profile: { model: 'ASR 1001-X', netflow_version: 'ipfix', export_destination: '10.200.0.20:2055', sampling_rate: 10, ssh_username_ref: 'netops', ssh_key_ref: 'autods-router-key', notes: 'Core router' } },
  ]
  nextRouterId = 3
  // Dedup-ux round state: devices, templates, sources, assignments.
  devices = [
    { id: 1, hostname: 'srv-01', role: 'router', address: '10.200.0.11', status: 'active' },
    { id: 2, hostname: 'sw-01', role: 'switch', address: '10.200.0.12', status: 'active' },
    { id: 3, hostname: 'ilo-01', role: 'ilo', address: '10.200.0.13', status: 'suspended' },
    { id: 4, hostname: 'fw-01', role: 'firewall', address: '10.200.0.14', status: 'active' },
    { id: 5, hostname: 'srv-02', role: 'router', address: '10.200.0.15', status: 'active' },
    { id: 6, hostname: 'mon-01', role: 'monitor', address: '10.200.0.16', status: 'active' },
  ]
  nextDeviceId = 7
  templates = [
    { id: 1, name: 'AUTODS-THROTTLE', purpose: 'quota throttle', version: 1, status: 'approved', device_type: 'cisco_ios', variables: 'service_id, quota_bytes', model: 'cisco_ios', action: 'throttle', enabled: true, content: 'tc class change dev {iface} parent 1: classid 1:10 htb rate 10mbit ceil 10mbit # service {service_id}' },
    { id: 2, name: 'AUTODS-SUSPEND', purpose: 'quota suspend', version: 2, status: 'approved', device_type: 'cisco_ios', variables: 'service_id', model: 'cisco_ios', action: 'suspend', enabled: true, content: 'tc qdisc add dev {iface} root netem loss 100% # service {service_id}' },
    { id: 3, name: 'AUTODS-RESUME', purpose: 'quota resume', version: 1, status: 'approved', device_type: 'cisco_ios', variables: 'service_id', model: 'cisco_ios', action: 'resume', enabled: true, content: 'tc qdisc del dev {iface} root # service {service_id}' },
    { id: 4, name: 'AUTODS-NOTIFY', purpose: 'quota notice', version: 3, status: 'draft', device_type: 'cisco_ios', variables: 'service_id, quota_percent', model: 'cisco_ios', action: 'notify', enabled: false, content: 'echo "quota {quota_percent}% reached" # service {service_id}' },
  ]
  nextTemplateId = 5
  nfsenSources = [
    { id: 1, name: 'lab-src-01', flow_version: 'v9', is_active: true, collector: '127.0.0.1:2055', bytes_total: NFSEN_TRAFFIC_BYTES[0], connection_type: 'NetFlow' },
    { id: 2, name: 'lab-src-02', flow_version: 'v9', is_active: true, collector: '127.0.0.1:2056', bytes_total: NFSEN_TRAFFIC_BYTES[1], connection_type: 'NetFlow' },
    { id: 3, name: 'edge-src-01', flow_version: 'v5', is_active: true, collector: '10.200.0.20:2055', bytes_total: NFSEN_TRAFFIC_BYTES[2], connection_type: 'NetFlow' },
  ]
  nextSourceId = 4
  mockPolicyAssignments = [
    { id: 1, policy_id: 3, scope: 'service', scope_id: '3', action: 'suspend' },
  ]
  nextAssignmentId = 2
  nextManualServiceId = 7
  mockEmailSettings = {
    smtp_host: '', smtp_port: 587, smtp_username: '', smtp_password_set: false,
    from_address: '', from_name: 'AutoDS', use_tls: true, use_ssl: false,
    timeout_seconds: 30, configured: false,
  }
  mockSiteSettings = { panel_domain: 'https://rzatkv.github.io/AutoDS/' }
  // Remove identifier-only + manual services created during the session.
  for (let i = services.length - 1; i >= 0; i--) {
    if (services[i].package === 'unassigned' || services[i].origin === 'manual') services.splice(i, 1)
  }
  nextServiceSeq = 7
  resetMockSystemState()
}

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
    const b = body as { name?: string; flow_version?: string; collector?: string; collector_host?: string; collector_port?: number; data_root?: string } | undefined
    const source = {
      id: nextSourceId, name: b?.name || `demo-src-${String(nextSourceId).padStart(2, '0')}`,
      flow_version: b?.flow_version || 'v9', is_active: true,
      collector: b?.collector || (b?.collector_host ? `${b.collector_host}:${b.collector_port ?? 2055}` : '127.0.0.1:2057'),
      bytes_total: 0, connection_type: 'NetFlow',
    }
    nextSourceId += 1
    nfsenSources.push(source)
    return { status: 'ok', source }
  }
  if (clean.match(/\/nfsen-sources\/\d+\/toggle/)) {
    const id = Number(clean.split('/')[2])
    const source = nfsenSources.find((s) => s.id === id)
    const wanted = (body as { is_active?: boolean } | undefined)?.is_active
    if (source) source.is_active = wanted !== undefined ? wanted : !source.is_active
    return { status: 'ok', is_active: source ? source.is_active : false }
  }
  if (clean.match(/\/nfsen-sources\/\d+\/shells/)) {
    const id = Number(clean.split('/')[2])
    const source = nfsenSources.find((s) => s.id === id)
    return { shells: shellsForDevice(source ? 'cisco_ios' : undefined) }
  }
  if (clean.match(/\/nfsen-sources\/\d+\/delete/)) {
    const id = Number((clean.match(/\/nfsen-sources\/(\d+)\/delete/) || [])[1])
    nfsenSources = nfsenSources.filter((s) => s.id !== id)
    return { status: 'deleted' }
  }
  if (clean.match(/\/nfsen-sources\/\d+\/update/)) {
    const id = Number((clean.match(/\/nfsen-sources\/(\d+)\/update/) || [])[1])
    const source = nfsenSources.find((s) => s.id === id)
    if (body && source) {
      const b = body as { name?: string; flow_version?: string; collector?: string; collector_host?: string; collector_port?: number; is_active?: boolean }
      if (b.name !== undefined) source.name = b.name
      if (b.flow_version !== undefined) source.flow_version = b.flow_version
      if (b.collector !== undefined) source.collector = b.collector
      if (b.collector_host !== undefined) {
        source.collector = `${b.collector_host}:${b.collector_port ?? 2055}`
      }
      if (b.is_active !== undefined) source.is_active = b.is_active
      return { status: 'ok', source }
    }
    return source ? { source } : {}
  }
  if (clean.match(/\/nfsen-sources\/\d+$/)) {
    const id = Number(clean.split('/').pop())
    const source = nfsenSources.find((s) => s.id === id)
    if ((body as { _method?: string } | undefined)?._method === 'DELETE') {
      nfsenSources = nfsenSources.filter((s) => s.id !== id)
      return { status: 'ok' }
    }
    if (body && source) {
      const b = body as { name?: string; flow_version?: string; collector?: string; is_active?: boolean }
      if (b.name !== undefined) source.name = b.name
      if (b.flow_version !== undefined) source.flow_version = b.flow_version
      if (b.collector !== undefined) source.collector = b.collector
      if (b.is_active !== undefined) source.is_active = b.is_active
      return { status: 'ok', source }
    }
    return source ? { source } : {}
  }
  if (clean.match(/\/command-templates\/\d+\/versions\/\d+\/dry-run/)) {
    return {
      rendered_text: '# Mock dry run — no real command is executed\n'
        + 'tc class change dev demo-iface parent 1: classid 1:10 htb rate 10mbit ceil 10mbit\n'
        + '# template AUTODS-THROTTLE v1, target ADS-SRV-2026-000001 (mock)',
    }
  }
  // Command templates (dedup-ux round §9): one per model + action.
  // Toggle first tries POST .../toggle; the frontend falls back to
  // PUT {enabled} when the toggle endpoint does not exist — both are
  // handled here so the demo works either way.
  if (clean.match(/\/command-templates\/\d+\/toggle/)) {
    const id = Number(clean.split('/')[2])
    const template = templates.find((t) => t.id === id)
    const wanted = (body as { enabled?: boolean; is_active?: boolean } | undefined)?.is_active
      ?? (body as { enabled?: boolean } | undefined)?.enabled
    if (template) {
      template.enabled = wanted !== undefined ? wanted : !template.enabled
      template.status = template.enabled ? 'approved' : 'draft'
    }
    return { status: 'ok', enabled: template ? template.enabled : false }
  }
  if (clean.includes('/command-templates/create')) {
    const b = body as { name?: string; model?: string; device_model?: string; action?: string; content?: string; body?: string; purpose?: string; device_type?: string; variables?: string } | undefined
    const template: CommandTemplate = {
      id: nextTemplateId, name: b?.name || `AUTODS-TEMPLATE-${nextTemplateId}`,
      purpose: b?.purpose || b?.action || 'custom', version: 1,
      status: 'draft', device_type: b?.device_type || b?.device_model || b?.model || 'cisco_ios',
      variables: b?.variables || 'service_id',
      model: b?.model || b?.device_model || b?.device_type || 'cisco_ios', action: b?.action || 'notify',
      enabled: true, content: b?.content ?? b?.body ?? '',
    }
    nextTemplateId += 1
    templates.push(template)
    return { status: 'created', template }
  }
  if (clean.match(/\/command-templates\/\d+\/delete/)) {
    const id = Number((clean.match(/\/command-templates\/(\d+)\/delete/) || [])[1])
    templates = templates.filter((t) => t.id !== id)
    return { status: 'deleted' }
  }
  if (clean.match(/\/command-templates\/\d+\/update/)) {
    const id = Number((clean.match(/\/command-templates\/(\d+)\/update/) || [])[1])
    const template = templates.find((t) => t.id === id)
    if (body && template) {
      const b = body as Partial<CommandTemplate> & { device_model?: string; body?: string; is_active?: boolean }
      if (b.name !== undefined) template.name = b.name
      if (b.model !== undefined || b.device_model !== undefined) {
        template.model = b.model ?? b.device_model ?? template.model
        template.device_type = template.model
      }
      if (b.action !== undefined) { template.action = b.action; template.purpose = b.action }
      if (b.content !== undefined || b.body !== undefined) template.content = b.content ?? b.body ?? template.content
      if (b.purpose !== undefined) template.purpose = b.purpose
      if (b.is_active !== undefined) {
        template.enabled = b.is_active
        template.status = b.is_active ? 'approved' : 'draft'
      }
      return { status: 'ok', template }
    }
    return template ? { template } : {}
  }
  if (clean.match(/\/command-templates\/\d+$/)) {
    const id = Number(clean.split('/').pop())
    const template = templates.find((t) => t.id === id)
    if ((body as { _method?: string } | undefined)?._method === 'DELETE') {
      templates = templates.filter((t) => t.id !== id)
      return { status: 'ok' }
    }
    if (body && template) {
      const b = body as Partial<CommandTemplate>
      if (b.name !== undefined) template.name = b.name
      if (b.model !== undefined) { template.model = b.model; template.device_type = b.model }
      if (b.device_type !== undefined) { template.device_type = b.device_type; template.model = b.device_type }
      if (b.action !== undefined) { template.action = b.action; template.purpose = b.action }
      if (b.content !== undefined) template.content = b.content
      if (b.purpose !== undefined) template.purpose = b.purpose
      if (b.variables !== undefined) template.variables = b.variables
      if (b.enabled !== undefined) {
        template.enabled = b.enabled
        template.status = b.enabled ? 'approved' : 'draft'
      }
      return { status: 'ok', template }
    }
    return template ? { template } : {}
  }
  if (clean.match(/\/policies\/\d+\/toggle/)) {
    return { status: 'ok', is_active: false }
  }
  // ---------- round endpoints (mock) ----------
  if (clean.match(/\/whmcs\/services\/[^/]+$/)) {
    const publicId = clean.split('/').pop() || ''
    const svc = services.find((s) => s.public_id === publicId)
    return { services: svc ? [svc] : [] }
  }
  if (clean.includes('/whmcs/sso')) {
    const token = (body as { token?: string } | undefined)?.token || ''
    if (token !== 'demo-sso-token') throw new Error('invalid sso token')
    return { status: 'ok', token: 'mock-token', service_id: 'ADS-SRV-2026-000001' }
  }
  if (clean.includes('/services/identifier')) {
    const b = body as { whmcs_service_id?: number; whmcs_client_id?: number } | undefined
    const publicId = `ADS-SRV-2026-${String(nextServiceSeq).padStart(6, '0')}`
    nextServiceSeq += 1
    const service: ServiceItem = {
      id: 100 + nextServiceSeq, public_id: publicId, status: 'pending',
      package: 'unassigned', monthly_quota_bytes: 1, used_bytes: 0,
    }
    services.push(service)
    return {
      status: 'created', identifier_only: true, public_id: publicId,
      id: service.id, whmcs_service_id: b?.whmcs_service_id ?? null,
      whmcs_client_id: b?.whmcs_client_id ?? null,
    }
  }
  if (clean.match(/\/services\/\d+\/effective-action/)) {
    const id = Number(clean.split('/')[2])
    const service = services.find((s) => s.id === id)
    // Precedence (dedup-ux round §10): the service's own assignment >
    // its group's default policy > an inherited (user/user-group)
    // assignment > none.
    const own = mockPolicyAssignments.find((a) => a.scope === 'service' && a.scope_id === String(id))
    if (own) {
      const policy = policies.find((p) => p.id === own.policy_id) ?? null
      return {
        level: 'service', action: own.action, scope: own.scope,
        policy: policy ? { id: policy.id, name: policy.name, action: own.action } : null,
        steps: policy ? (mockPolicySteps[policy.id] ?? []) : [],
      }
    }
    const group = mockGroups.find((g) => g.member_ids.includes(id))
    const policy = group?.default_policy_id
      ? policies.find((p) => p.id === group.default_policy_id) ?? null
      : null
    if (policy) {
      return {
        level: 'group', action: policy.action, scope: 'product_group',
        policy: { id: policy.id, name: policy.name, action: policy.action },
        steps: mockPolicySteps[policy.id] ?? [],
      }
    }
    // Inherited: a user-scope assignment for the service's owner, or a
    // user-group assignment (applies to every service in the demo).
    const owner = service?.customer
    const inherited = mockPolicyAssignments.find((a) =>
      (a.scope === 'user' && owner !== undefined && a.scope_id === owner)
      || a.scope === 'user_group')
    if (inherited) {
      const ipolicy = policies.find((p) => p.id === inherited.policy_id) ?? null
      return {
        level: 'inherited', action: inherited.action, scope: inherited.scope,
        policy: ipolicy ? { id: ipolicy.id, name: ipolicy.name, action: inherited.action } : null,
        steps: ipolicy ? (mockPolicySteps[ipolicy.id] ?? []) : [],
      }
    }
    return { level: 'none', action: null, scope: null, policy: null, steps: [] }
  }
  if (clean.match(/\/service-groups\/\d+\/members\/\d+$/) && (body as { _method?: string } | undefined)?._method === 'DELETE') {
    const parts = clean.split('/')
    const group = mockGroups.find((g) => g.id === Number(parts[2]))
    if (group) group.member_ids = group.member_ids.filter((m) => m !== Number(parts[4]))
    return { status: 'ok' }
  }
  if (clean.match(/\/service-groups\/\d+\/members$/)) {
    const groupId = Number(clean.split('/')[2])
    const b = body as { service_id?: number } | undefined
    const group = mockGroups.find((g) => g.id === groupId)
    if (group && b?.service_id) {
      mockGroups.forEach((g) => { g.member_ids = g.member_ids.filter((m) => m !== b.service_id) })
      group.member_ids.push(b.service_id)
    }
    return { status: 'ok' }
  }
  if (clean.match(/\/service-groups\/\d+$/) && (body as { _method?: string } | undefined)?._method === 'DELETE') {
    const groupId = Number(clean.split('/')[2])
    mockGroups = mockGroups.filter((g) => g.id !== groupId)
    return { status: 'ok' }
  }
  if (clean.includes('/service-groups/create')) {
    const b = body as { name?: string; description?: string; default_policy_id?: number | null } | undefined
    const group: MockGroup = {
      id: nextGroupId, name: b?.name || `Group-${nextGroupId}`,
      description: b?.description || '', default_policy_id: b?.default_policy_id ?? null,
      member_ids: [],
    }
    nextGroupId += 1
    mockGroups.push(group)
    return { status: 'created', group: groupRow(group) }
  }
  if (clean.match(/\/service-groups\/\d+$/)) {
    const groupId = Number(clean.split('/')[2])
    const group = mockGroups.find((g) => g.id === groupId)
    if (!group) return {}
    return {
      group: {
        ...groupRow(group),
        members: group.member_ids.map((id) => {
          const s = services.find((x) => x.id === id)
          return s ? { id: s.id, public_id: s.public_id, package: s.package, status: s.status } : null
        }).filter(Boolean),
      },
    }
  }
  if (clean.includes('/service-groups')) return { groups: mockGroups.map(groupRow) }
  if (clean.match(/\/policies\/\d+\/steps\/\d+\/delete/) && (body as { _method?: string } | undefined)?._method === 'DELETE') {
    const stepId = Number((clean.match(/\/steps\/(\d+)\/delete/) || [])[1])
    for (const key of Object.keys(mockPolicySteps)) {
      mockPolicySteps[Number(key)] = mockPolicySteps[Number(key)].filter((s) => s.id !== stepId)
    }
    return { status: 'ok' }
  }
  if (clean.match(/\/policies\/\d+\/steps\/\d+$/) && (body as { _method?: string } | undefined)?._method === 'DELETE') {
    const stepId = Number(clean.split('/').pop())
    for (const key of Object.keys(mockPolicySteps)) {
      mockPolicySteps[Number(key)] = mockPolicySteps[Number(key)].filter((s) => s.id !== stepId)
    }
    return { status: 'ok' }
  }
  if (clean.includes('/policies/') && clean.includes('/steps/create')) {
    const policyId = Number(clean.split('/')[2])
    const b = body as { kind?: string; channel?: string | null; template_version_id?: number | null } | undefined
    const step = {
      id: nextStepId, step_order: (mockPolicySteps[policyId]?.length ?? 0) + 1,
      kind: b?.kind || 'notify', channel: b?.channel ?? null,
      template_version_id: b?.template_version_id ?? null, params: null, is_active: true,
    }
    nextStepId += 1
    ;(mockPolicySteps[policyId] = mockPolicySteps[policyId] ?? []).push(step)
    return { status: 'created', step }
  }
  if (clean.match(/\/policies\/\d+\/steps$/)) {
    const policyId = Number(clean.split('/')[2])
    return { steps: mockPolicySteps[policyId] ?? [] }
  }
  // Policy assignments (dedup-ux round §10): exhaustion action of a
  // policy at product_group | service | user_group | user scope.
  // POST /policies/<id>/assign (backend shape): {scope, scope_id,
  // priority} — the policy in the path IS the action. The stored mock
  // row keeps the policy's action for the table's Action column.
  if (clean.match(/\/policies\/\d+\/assign$/)) {
    const policyId = Number(clean.split('/')[2])
    if (body && (body as { scope?: string }).scope) {
      const b = body as { scope: string; scope_id: string | number; priority?: number }
      const policy = policies.find((p) => p.id === policyId)
      const assignment: MockPolicyAssignment = {
        id: nextAssignmentId, policy_id: policyId,
        scope: b.scope, scope_id: String(b.scope_id), action: policy?.action ?? 'suspend',
      }
      nextAssignmentId += 1
      mockPolicyAssignments.push(assignment)
      return { status: 'created', assignment }
    }
    return { assignments: mockPolicyAssignments.filter((a) => a.policy_id === policyId) }
  }
  if (clean.match(/\/policies\/\d+$/)) {
    const policyId = Number(clean.split('/').pop())
    const policy = policies.find((p) => p.id === policyId)
    if (!policy) return {}
    return {
      ...policy,
      assignments: mockPolicyAssignments.filter((a) => a.policy_id === policyId),
    }
  }
  if (clean.match(/\/policies\/\d+\/assignments$/)) {
    const policyId = Number(clean.split('/')[2])
    if (body && (body as { scope?: string }).scope) {
      const b = body as { scope: string; scope_id: string | number; action: string }
      const assignment: MockPolicyAssignment = {
        id: nextAssignmentId, policy_id: policyId,
        scope: b.scope, scope_id: String(b.scope_id), action: b.action,
      }
      nextAssignmentId += 1
      mockPolicyAssignments.push(assignment)
      return { status: 'created', assignment }
    }
    return { assignments: mockPolicyAssignments.filter((a) => a.policy_id === policyId) }
  }
  if (clean.includes('/sources')) {
    return { nfsen_sources: nfsenSources, routers: mockRouters }
  }
  if (clean.includes('/devices/create')) {
    const b = body as { name?: string; hostname?: string; role?: string; device_type?: string; address?: string; status?: string; is_active?: boolean; mgmt_ip?: string; mgmt_port?: number; model?: string; netflow_version?: string; export_destination?: string; sampling_rate?: number; ssh_username_ref?: string; ssh_key_ref?: string; notes?: string } | undefined
    // A device (hostname/role/device_type) vs a router (mgmt_ip +
    // NetFlow profile): both are created through this endpoint; the
    // shape of the body decides which list grows.
    if (b?.hostname || b?.role || b?.device_type) {
      const device = {
        id: nextDeviceId, hostname: b.hostname || b.name || `dev-${nextDeviceId}`,
        role: b.role || b.device_type || 'router', address: b.address || b.mgmt_ip || '',
        status: b.status || (b.is_active === false ? 'suspended' : 'active'),
      }
      nextDeviceId += 1
      devices.push(device)
      return { status: 'created', device }
    }
    const router = {
      id: nextRouterId, name: b?.name || `rtr-${nextRouterId}`, mgmt_ip: b?.mgmt_ip || '',
      mgmt_port: b?.mgmt_port ?? 22, device_type: 'cisco_ios', is_active: true,
      connection_type: 'SSH',
      router_profile: {
        model: b?.model || '', netflow_version: b?.netflow_version || 'v9',
        export_destination: b?.export_destination || '', sampling_rate: b?.sampling_rate ?? 1,
        ssh_username_ref: b?.ssh_username_ref || '', ssh_key_ref: b?.ssh_key_ref || '',
        notes: b?.notes || '',
      },
    }
    nextRouterId += 1
    mockRouters.push(router)
    return { status: 'created', device: router }
  }
  if (clean.match(/\/devices\/\d+\/shells/)) {
    const deviceId = Number(clean.split('/')[2])
    const device = devices.find((d) => d.id === deviceId)
    const router = mockRouters.find((r) => r.id === deviceId)
    const type = device ? (device.role === 'router' ? 'cisco_ios' : device.role) : router?.device_type
    return { shells: shellsForDevice(type) }
  }
  if (clean.match(/\/devices\/\d+$/)) {
    const deviceId = Number(clean.split('/').pop())
    const device = devices.find((d) => d.id === deviceId)
    const router = mockRouters.find((r) => r.id === deviceId)
    if ((body as { _method?: string } | undefined)?._method === 'DELETE') {
      devices = devices.filter((d) => d.id !== deviceId)
      mockRouters = mockRouters.filter((r) => r.id !== deviceId)
      return { status: 'ok' }
    }
    if (body && device) {
      const b = body as { hostname?: string; name?: string; role?: string; device_type?: string; address?: string; mgmt_ip?: string; status?: string; is_active?: boolean }
      if (b.hostname !== undefined || b.name !== undefined) device.hostname = b.hostname ?? b.name ?? device.hostname
      if (b.role !== undefined || b.device_type !== undefined) device.role = b.role ?? b.device_type ?? device.role
      if (b.address !== undefined || b.mgmt_ip !== undefined) device.address = b.address ?? b.mgmt_ip ?? device.address
      if (b.status !== undefined) device.status = b.status
      if (b.is_active !== undefined) device.status = b.is_active ? 'active' : 'suspended'
      return { status: 'ok', device }
    }
    if (body && router) {
      const b = body as { name?: string; mgmt_ip?: string; mgmt_port?: number; connection_type?: string; is_active?: boolean }
      if (b.name !== undefined) router.name = b.name
      if (b.mgmt_ip !== undefined) router.mgmt_ip = b.mgmt_ip
      if (b.mgmt_port !== undefined) router.mgmt_port = b.mgmt_port
      if (b.connection_type !== undefined) router.connection_type = b.connection_type
      if (b.is_active !== undefined) router.is_active = b.is_active
      return { status: 'ok', device: router }
    }
    return device ? { device } : router ? { device: router } : {}
  }
  if (clean.match(/\/devices\/\d+\/router-profile/)) {
    const deviceId = Number(clean.split('/')[2])
    const b = body as Record<string, string | number> | undefined
    const router = mockRouters.find((r) => r.id === deviceId)
    if (router && b) {
      router.router_profile = { ...router.router_profile, ...b } as typeof router.router_profile
    }
    return { status: 'ok', router_profile: router?.router_profile ?? null }
  }
  if (clean.includes('/settings/email/test')) {
    if (!mockEmailSettings.configured) throw new Error('smtp not configured')
    return { status: 'sent', to: (body as { to?: string } | undefined)?.to || '' }
  }
  if (clean.includes('/settings/email/update')) {
    const b = body as Record<string, string | number | boolean> | undefined
    if (!b) throw new Error('invalid settings')
    if (b.use_tls && b.use_ssl) throw new Error('tls and ssl are mutually exclusive')
    if (b.smtp_host && !b.from_address && !mockEmailSettings.from_address) throw new Error('from_address is required when smtp_host is set')
    mockEmailSettings = {
      ...mockEmailSettings,
      smtp_host: String(b.smtp_host ?? mockEmailSettings.smtp_host),
      smtp_port: Number(b.smtp_port ?? mockEmailSettings.smtp_port),
      smtp_username: String(b.smtp_username ?? mockEmailSettings.smtp_username),
      smtp_password_set: b.smtp_password ? true : mockEmailSettings.smtp_password_set,
      from_address: String(b.from_address ?? mockEmailSettings.from_address),
      from_name: String(b.from_name ?? mockEmailSettings.from_name),
      use_tls: Boolean(b.use_tls ?? mockEmailSettings.use_tls),
      use_ssl: Boolean(b.use_ssl ?? mockEmailSettings.use_ssl),
      timeout_seconds: Number(b.timeout_seconds ?? mockEmailSettings.timeout_seconds),
    }
    mockEmailSettings.configured = Boolean(mockEmailSettings.smtp_host && mockEmailSettings.from_address)
    return { ...mockEmailSettings }
  }
  if (clean.includes('/settings/email')) return { ...mockEmailSettings }
  if (clean.includes('/settings/site/update')) {
    const b = body as { panel_domain?: string } | undefined
    const value = (b?.panel_domain || '').trim()
    if (value) {
      if (!/^https?:\/\/[^/]+$/.test(value.replace(/\/+$/, ''))) throw new Error('panel_domain must be a valid http(s) URL')
      mockSiteSettings = { panel_domain: value.replace(/\/+$/, '') }
    } else {
      mockSiteSettings = { panel_domain: '' }
    }
    return { ...mockSiteSettings }
  }
  if (clean.includes('/settings/site')) return { ...mockSiteSettings }
  if (clean.match(/\/customers\/\d+$/)) {
    const id = Number(clean.split('/').pop())
    const customer = customers.find((c) => c.id === id)
    return customer ? { customer: customerDetail(customer) } : {}
  }
  if (clean.includes('/customers')) return { customers: customers.map(customerRow) }
  if (clean.includes('/usage/dashboard')) {
    return { service: { id: 1, public_id: 'ADS-SRV-2026-000001' }, summary, charts: series, alerts }
  }
  if (clean.includes('/usage/summary')) return summary
  if (clean.includes('/usage/alerts')) return { alerts }
  if (clean.includes('/usage/series')) {
    return { rows: seriesFor(query.get('granularity') || 'daily') }
  }
  // Manual services (dedup-ux round §6): admin-created, origin 'manual',
  // no WHMCS involved. POST /services creates, PUT updates, DELETE
  // removes. A body distinguishes a write from the plain GET list/single
  // reads below (apiGet calls mockGet with no body).
  if (clean === '/services' && body && !(body as { _method?: string })._method) {
    const b = body as { public_id?: string; package?: string; monthly_quota_bytes?: number; monthly_quota_gb?: number; customer?: string; customer_name?: string; customer_id?: number | string; status?: string; origin?: string }
    const quota = b.monthly_quota_bytes
      ?? (b.monthly_quota_gb !== undefined ? gib(b.monthly_quota_gb) : gib(32))
    // Backend manual-create contract: the server sets status 'pending'
    // and generates the public id + 30-day period; the client sends the
    // customer by name or existing WHMCS client id.
    const service: ServiceItem = {
      id: nextManualServiceId,
      public_id: b.public_id || `ADS-SRV-2026-${String(nextManualServiceId).padStart(6, '0')}`,
      status: b.origin === 'manual' ? 'pending' : (b.status || 'active'), package: b.package || 'DS-MANUAL-32',
      monthly_quota_bytes: quota,
      customer: b.customer_name ?? b.customer
        ?? (b.customer_id !== undefined ? `WHMCS #${b.customer_id}` : ''),
      used_bytes: 0, origin: b.origin || 'manual',
    }
    nextManualServiceId += 1
    services.push(service)
    return { status: 'created', service }
  }
  if (clean.match(/\/services\/\d+\/(suspend|unsuspend)/)) {
    const id = Number(clean.split('/')[2])
    const service = services.find((s) => Number(s.id) === id)
    if (service) service.status = clean.includes('/suspend') && !clean.includes('/unsuspend') ? 'suspended' : 'active'
    return { status: 'ok', service: service ?? null }
  }
  if (clean.match(/\/services\/\d+\/usage/)) {
    const id = Number(clean.split('/')[2])
    return { rows: usageRowsFor(id) }
  }
  if (clean.match(/\/services\/\d+$/)) {
    const id = Number(clean.split('/').pop())
    const service = services.find((s) => s.id === id)
    if ((body as { _method?: string } | undefined)?._method === 'DELETE') {
      for (let i = services.length - 1; i >= 0; i--) {
        if (services[i].id === id) services.splice(i, 1)
      }
      return { status: 'ok' }
    }
    if (body && service) {
      const b = body as { package?: string; monthly_quota_bytes?: number; monthly_quota_gb?: number; customer?: string; status?: string }
      if (b.package !== undefined) service.package = b.package
      if (b.monthly_quota_bytes !== undefined) service.monthly_quota_bytes = b.monthly_quota_bytes
      if (b.monthly_quota_gb !== undefined) service.monthly_quota_bytes = gib(b.monthly_quota_gb)
      if (b.customer !== undefined) service.customer = b.customer
      if (b.status !== undefined) service.status = b.status
      return { status: 'ok', service }
    }
    return service || {}
  }
  if (clean.includes('/services')) return { services }
  if (clean.includes('/nfsen-sources')) return { sources: nfsenSources }
  if (clean.includes('/command-templates')) {
    const model = query.get('model')
    const action = query.get('action')
    return {
      templates: templates.filter((t) =>
        (!model || t.model === model || t.device_type === model)
        && (!action || t.action === action)),
    }
  }
  if (clean.includes('/command-executions')) return { executions: shellExecutions }
  if (clean === '/policies') return { policies }
  // Reports export (dedup-ux round §3): date range + scope filter
  // (user_group:<id> | user:<id> | service:<id>) + format csv|json.
  // The scope narrows the rows; the frontend downloads the result.
  if (clean.includes('/reports/export')) {
    // Backend shape: ?type=top_consumers&output=json&from_/to_ (or
    // legacy from/to) &customer_group_id|customer_id|service_id. The
    // legacy ?scope=service:<id>&format=csv form is kept for the
    // direct-mock test — both resolve to the same filtered rows.
    const format = query.get('output') ?? query.get('format') ?? 'csv'
    const scope = query.get('scope') || ''
    const from = query.get('from') || query.get('from_') || ''
    const to = query.get('to') || query.get('to_') || ''
    const serviceId = query.get('service_id') || ''
    const customerId = query.get('customer_id') || ''
    let rows = topConsumers().map((row) => ({ service: row.public_id, bytes_total: row.bytes_total }))
    const serviceScope = serviceId || (scope.startsWith('service:') ? scope.slice('service:'.length) : '')
    const userScope = scope.startsWith('user:') ? scope.slice('user:'.length) : ''
    if (serviceScope) rows = rows.filter((r) => r.service === serviceScope)
    if (userScope) {
      rows = rows.filter((r) => {
        const svc = services.find((s) => s.public_id === r.service)
        return svc?.customer === userScope
      })
    }
    if (customerId) {
      // Mock services key their owner as `demo-customer-0<id>`.
      const ownerKey = `demo-customer-0${customerId}`
      rows = rows.filter((r) => {
        const svc = services.find((s) => s.public_id === r.service)
        return svc?.customer === ownerKey
      })
    }
    const csv = ['service,bytes_total', ...rows.map((r) => `${r.service},${r.bytes_total}`)].join('\n')
    return { type: query.get('type') ?? 'top_consumers', format, from, to, scope, rows, row_count: rows.length, csv }
  }
  if (clean.includes('/reports/top-consumers')) return { rows: topConsumers() }
  if (clean.includes('/reports/peak-analysis')) {
    return peakAnalysis()
  }
  if (clean.includes('/reports')) return { rows: series.daily }
  if (clean.includes('/devices')) return { devices }
  if (clean.includes('/admins')) return { admins }
  // Activity history (dedup-ux round §5): audit + system logs merged
  // into one feed, filterable by type, user, date range and text.
  if (clean.includes('/activity-log')) {
    const type = query.get('type') || ''
    const user = (query.get('user') || '').toLowerCase()
    const from = query.get('from') || ''
    const to = query.get('to') || ''
    const q = (query.get('q') || '').toLowerCase()
    const items = [
      ...auditLogs.map((log) => ({ id: `audit-${log.id}`, type: 'audit', user: log.actor, action: log.action, target: log.target, time: log.created_at })),
      ...systemLogs.map((log) => ({ id: `system-${log.id}`, type: 'system', user: 'system', action: log.level, target: log.message, time: log.created_at })),
    ].filter((item) =>
      (!type || item.type === type)
      && (!user || item.user.toLowerCase().includes(user))
      && (!from || item.time.slice(0, 10) >= from)
      && (!to || item.time.slice(0, 10) <= to)
      && (!q || item.action.toLowerCase().includes(q) || item.target.toLowerCase().includes(q)))
    return { items }
  }
  if (clean.includes('/audit-logs')) return { logs: auditLogs }
  if (clean.includes('/system-logs')) return { logs: systemLogs }
  if (clean.includes('/notifications/sent-log') || clean.includes('/notifications/sent')) {
    const server = (query.get('server') || '').toLowerCase()
    const owner = (query.get('owner') || '').toLowerCase()
    const channel = query.get('channel') || ''
    const status = query.get('status') || ''
    return {
      items: sentNotifications.filter((item) =>
        (!server || item.server.toLowerCase().includes(server))
        && (!owner || item.owner.toLowerCase().includes(owner))
        && (!channel || item.channel === channel)
        && (!status || item.status === status)),
    }
  }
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
  // ---------- combined-round system endpoints (mock) ----------
  // §11 roles & permissions
  if (clean.includes('/roles/create')) {
    const b = body as { code?: string; name_en?: string; name_fa?: string; permissions?: string[] } | undefined
    if (!b?.name_en || !b?.name_fa) throw new Error('name_en and name_fa are required')
    const code = (b.code || '').trim() || `role_${nextRoleId}`
    if (mockRoles.some((r) => r.code === code)) throw new Error('role code already exists')
    const role: MockRole = { id: nextRoleId, code, name_en: b.name_en, name_fa: b.name_fa, permissions: [...(b.permissions ?? [])] }
    nextRoleId += 1
    mockRoles = [...mockRoles, role]
    return { ...role }
  }
  if (clean.match(/\/roles\/\d+\/delete/)) {
    const id = Number((clean.match(/\/roles\/(\d+)\/delete/) || [])[1])
    mockRoles = mockRoles.filter((r) => r.id !== id)
    return { status: 'deleted' }
  }
  if (clean.match(/\/roles\/\d+$/)) {
    const id = Number((clean.match(/\/roles\/(\d+)$/) || [])[1])
    const b = body as { name_en?: string; name_fa?: string; permissions?: string[] } | undefined
    const role = mockRoles.find((r) => r.id === id)
    if (!role) throw new Error('role not found')
    if (b?.name_en) role.name_en = b.name_en
    if (b?.name_fa) role.name_fa = b.name_fa
    if (Array.isArray(b?.permissions)) role.permissions = [...b.permissions]
    return { ...role }
  }
  if (clean.includes('/roles')) return { roles: mockRoles }
  if (clean.includes('/permissions')) return { permissions: mockPermissionsList }
  // §12 integration settings (secret inputs only flip the *_configured flag)
  if (clean.includes('/settings/telegram/update')) {
    const b = body as { enabled?: boolean; chat_id?: string; bot_token?: string } | undefined
    if (b?.enabled !== undefined) mockTelegramSettings.enabled = b.enabled
    if (b?.chat_id !== undefined) mockTelegramSettings.chat_id = b.chat_id
    if (b?.bot_token) mockTelegramSettings.bot_token_configured = true
    return { ...mockTelegramSettings }
  }
  if (clean.includes('/settings/telegram')) return { ...mockTelegramSettings }
  if (clean.includes('/settings/sms/update')) {
    const b = body as { enabled?: boolean; provider?: string; sender?: string; api_key?: string } | undefined
    if (b?.enabled !== undefined) mockSmsSettings.enabled = b.enabled
    if (b?.provider !== undefined) mockSmsSettings.provider = b.provider
    if (b?.sender !== undefined) mockSmsSettings.sender = b.sender
    if (b?.api_key) mockSmsSettings.api_key_configured = true
    return { ...mockSmsSettings }
  }
  if (clean.includes('/settings/sms')) return { ...mockSmsSettings }
  if (clean.includes('/settings/webhooks/update')) {
    const b = body as { enabled?: boolean; url?: string; events?: string[]; secret?: string } | undefined
    if (b?.enabled !== undefined) mockWebhooksSettings.enabled = b.enabled
    if (b?.url !== undefined) mockWebhooksSettings.url = b.url
    if (Array.isArray(b?.events)) mockWebhooksSettings.events = [...b.events]
    if (b?.secret) mockWebhooksSettings.secret_configured = true
    return { ...mockWebhooksSettings }
  }
  if (clean.includes('/settings/webhooks')) return { ...mockWebhooksSettings }
  if (clean.includes('/settings/social-login/update')) {
    const b = body as { telegram_enabled?: boolean; telegram_bot_username?: string; telegram_bot_token?: string; google_enabled?: boolean; google_client_id?: string; google_client_secret?: string } | undefined
    if (b?.telegram_enabled !== undefined) mockSocialLoginSettings.telegram_enabled = b.telegram_enabled
    if (b?.telegram_bot_username !== undefined) mockSocialLoginSettings.telegram_bot_username = b.telegram_bot_username
    if (b?.telegram_bot_token) mockSocialLoginSettings.telegram_bot_token_configured = true
    if (b?.google_enabled !== undefined) mockSocialLoginSettings.google_enabled = b.google_enabled
    if (b?.google_client_id !== undefined) mockSocialLoginSettings.google_client_id = b.google_client_id
    if (b?.google_client_secret) mockSocialLoginSettings.google_client_secret_configured = true
    return { ...mockSocialLoginSettings }
  }
  if (clean.includes('/settings/social-login')) return { ...mockSocialLoginSettings }
  if (clean.includes('/settings/captcha/update')) {
    const b = body as { enabled?: boolean; provider?: string; recaptcha_site_key?: string; recaptcha_secret?: string; custom_models?: string[] } | undefined
    if (b?.enabled !== undefined) mockCaptchaSettings.enabled = b.enabled
    if (b?.provider !== undefined) mockCaptchaSettings.provider = b.provider
    if (b?.recaptcha_site_key !== undefined) mockCaptchaSettings.recaptcha_site_key = b.recaptcha_site_key
    if (b?.recaptcha_secret) mockCaptchaSettings.recaptcha_secret_configured = true
    if (Array.isArray(b?.custom_models)) mockCaptchaSettings.custom_models = [...b.custom_models]
    return { ...mockCaptchaSettings }
  }
  if (clean.includes('/settings/captcha')) return { ...mockCaptchaSettings }
  // Widget row cap: clamped 1..20; persisted to localStorage so a demo
  // reload keeps the admin's choice (the in-memory mock alone forgets).
  if (clean.includes('/settings/widgets/update')) {
    const b = body as { rows_visible?: number } | undefined
    const n = Math.floor(b?.rows_visible ?? mockWidgetSettings.rows_visible)
    mockWidgetSettings.rows_visible = Number.isFinite(n)
      ? Math.min(20, Math.max(1, n))
      : mockWidgetSettings.rows_visible
    try { window.localStorage.setItem('autods.widget.rows', String(mockWidgetSettings.rows_visible)) } catch { /* non-browser */ }
    return { ...mockWidgetSettings }
  }
  if (clean.includes('/settings/widgets')) return { ...mockWidgetSettings }
  // §13 managed languages
  if (clean.includes('/languages/create')) {
    const b = body as { code?: string; name?: string; direction?: string; strings?: Record<string, string> } | undefined
    if (!b?.code || !b?.name) throw new Error('code and name are required')
    if (mockLanguages.some((l) => l.code === b.code)) throw new Error('language code already exists')
    if (b.direction !== 'rtl' && b.direction !== 'ltr') throw new Error('direction must be rtl or ltr')
    const language: MockLanguage = { code: b.code, name: b.name, direction: b.direction, strings: b.strings ?? {}, is_active: true }
    mockLanguages = [...mockLanguages, language]
    return { ...language }
  }
  if (clean.match(/\/languages\/[^/]+$/)) {
    const code = clean.split('/').pop() || ''
    const isDelete = (body as { _method?: string } | undefined)?._method === 'DELETE'
    const language = mockLanguages.find((l) => l.code === code)
    if (!language) throw new Error('language not found')
    if (isDelete) {
      if (code === 'fa' || code === 'en') throw new Error('built-in languages cannot be deleted')
      mockLanguages = mockLanguages.filter((l) => l.code !== code)
      return { status: 'deleted' }
    }
    const b = body as { name?: string; direction?: string; strings?: Record<string, string> } | undefined
    if (b?.name) language.name = b.name
    if (b?.direction === 'rtl' || b?.direction === 'ltr') language.direction = b.direction
    if (b?.strings) language.strings = b.strings
    return { ...language }
  }
  if (clean.includes('/languages')) return { languages: mockLanguages }
  // §18 connected accounts
  if (clean.match(/\/users\/me\/connected-accounts\/[^/]+\/link/)) {
    const provider = (clean.match(/connected-accounts\/([^/]+)\/link/) || [])[1] || ''
    const b = body as { handle?: string } | undefined
    const row = mockConnectedAccounts.find((a) => a.provider === provider)
    if (!row) throw new Error('unknown provider')
    row.linked = true
    row.handle = b?.handle || null
    row.linked_at = new Date().toISOString()
    return { ...row }
  }
  if (clean.match(/\/users\/me\/connected-accounts\/[^/]+$/)) {
    const provider = clean.split('/').pop() || ''
    const row = mockConnectedAccounts.find((a) => a.provider === provider)
    if (!row) throw new Error('unknown provider')
    row.linked = false
    row.handle = null
    row.linked_at = null
    return { provider, linked: false }
  }
  if (clean.includes('/users/me/connected-accounts')) return { accounts: mockConnectedAccounts }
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

// ---------------------------------------------------------------------------
// Live simulation (moved here by the dedup-ux round §1: mockData.ts is now
// the single mock source; src/live/liveMock.ts is a thin re-export shim).
//
// The Django backend API contract is fixed and there is no backend in demo
// mode, so this module keeps its own evolving state SEEDED from mockGet()
// (read-only) and advances it one small step per tick.
//
// Single source of truth: the dashboard summary from mockGet('/usage/summary')
// is the headline total (quota 1024 GiB, used 307.2 GiB at seed). Every other
// number is DERIVED from the one state, so the paths can never contradict
// each other. Per-service used_bytes are seeded from mockGet('/services')
// relative shares, scaled so they sum EXACTLY to the headline total;
// total used is always the exact sum of per-service used_bytes.
// ---------------------------------------------------------------------------

export type LiveSeriesPoint = { period: string; bytes_total: number }

export type LiveService = ServiceItem & { used_bytes: number }

export type LiveMockState = {
  totalQuotaBytes: number
  services: LiveService[]
  daily: LiveSeriesPoint[]
  weekly: LiveSeriesPoint[]
  monthly: LiveSeriesPoint[]
  alerts: Alert[]
  summaryServiceId: number
  summaryPublicId: string
  tick: number
}

/** Per-service usage-row factor, identical to mockData usageRowsFor. */
const SERVICE_FACTORS = [1, 0.65, 2.4, 1.1, 0.25, 1.8]

export const ALERT_THRESHOLDS = [50, 80, 90, 95, 100]

function sumUsed(services: LiveService[]): number {
  return services.reduce((total, service) => total + service.used_bytes, 0)
}

/** Headline total used (bytes): the exact sum of per-service used_bytes. */
export function totalUsedBytes(state: LiveMockState): number {
  return sumUsed(state.services)
}

/** The usage summary, derived from the single state — never stored twice. */
export function summaryFor(state: LiveMockState): UsageSummary {
  const used = totalUsedBytes(state)
  const quota = state.totalQuotaBytes
  return {
    service_id: state.summaryServiceId,
    public_id: state.summaryPublicId,
    quota_bytes: quota,
    used_bytes: used,
    remaining_bytes: Math.max(0, quota - used),
    used_percent: Math.round((used / quota) * 1000) / 10,
    is_incomplete: false,
  }
}

/** Top consumers: the services ordered by used_bytes, descending. */
export function topConsumersFor(
  state: LiveMockState,
): Array<{ public_id: string; bytes_total: number }> {
  return [...state.services]
    .sort((a, b) => b.used_bytes - a.used_bytes)
    .map((service) => ({ public_id: service.public_id, bytes_total: service.used_bytes }))
}

/** Peak analysis: the largest point of the live daily series. */
export function peakFor(state: LiveMockState): { peak_period: string; peak_bytes: number } {
  const peak = state.daily.reduce((best, point) =>
    point.bytes_total > best.bytes_total ? point : best,
  state.daily[0])
  return { peak_period: peak.period, peak_bytes: peak.bytes_total }
}

function severityForThreshold(threshold: number): Alert['severity'] {
  if (threshold >= 95) return 'critical'
  if (threshold >= 80) return 'warning'
  return 'info'
}

function flipSeverity(severity: Alert['severity']): Alert['severity'] {
  if (severity === 'info') return 'warning'
  if (severity === 'warning') return 'critical'
  return 'warning'
}

export function seedMockState(): LiveMockState {
  const summary = mockGet('/usage/summary') as UsageSummary
  const { services } = mockGet('/services') as { services: ServiceItem[] }
  const daily = (mockGet('/usage/series?granularity=daily') as { rows: LiveSeriesPoint[] }).rows
  const weekly = (mockGet('/usage/series?granularity=weekly') as { rows: LiveSeriesPoint[] }).rows
  const monthly = (mockGet('/usage/series?granularity=monthly') as { rows: LiveSeriesPoint[] }).rows
  const { alerts } = mockGet('/usage/alerts') as { alerts: Alert[] }

  // Scale the seeded per-service used_bytes so they sum EXACTLY to the
  // headline total. The raw mock services sum to ~6.5 TB while the headline
  // total is 307.2 GiB, so raw values would contradict the summary.
  const rawTotal = services.reduce((total, service) => total + (service.used_bytes ?? 0), 0)
  const scale = rawTotal > 0 ? summary.used_bytes / rawTotal : 0
  const scaled: LiveService[] = services.map((service) => ({
    ...service,
    used_bytes: Math.floor((service.used_bytes ?? 0) * scale),
  }))
  // Integer rounding remainder goes to the largest service, keeping the sum exact.
  const remainder = summary.used_bytes - sumUsed(scaled)
  if (scaled.length > 0 && remainder !== 0) {
    let largest = scaled[0]
    for (const service of scaled) {
      if (service.used_bytes > largest.used_bytes) largest = service
    }
    largest.used_bytes += remainder
  }

  return {
    totalQuotaBytes: summary.quota_bytes,
    services: scaled,
    daily: daily.map((point) => ({ ...point })),
    weekly: weekly.map((point) => ({ ...point })),
    monthly: monthly.map((point) => ({ ...point })),
    alerts: alerts.map((alert) => ({ ...alert })),
    summaryServiceId: summary.service_id,
    summaryPublicId: summary.public_id,
    tick: 0,
  }
}

export function tickMockState(
  state: LiveMockState,
  random: () => number = Math.random,
): LiveMockState {
  const usedBefore = totalUsedBytes(state)
  const percentBefore = (usedBefore / state.totalQuotaBytes) * 100

  // --- Grow usage: ~2-4 GB per HOUR of demo time. The central ticker
  // advances exactly once per 5s (720 ticks/hour), so each tick adds
  // quota * (2.5e-6 + random() * 2.5e-6) — about 2.75-5.5 MB per tick
  // at the 1024 GiB headline quota. Split by current used share.
  const headroom = Math.max(0, state.totalQuotaBytes - usedBefore)
  let totalDelta = Math.round(state.totalQuotaBytes * (2.5e-6 + random() * 2.5e-6))
  totalDelta = Math.min(totalDelta, headroom)
  const services: LiveService[] = state.services.map((service) => ({ ...service }))
  if (totalDelta > 0 && services.length > 0) {
    const shares = services.map((service) =>
      usedBefore > 0 ? service.used_bytes / usedBefore : 1 / services.length,
    )
    const deltas = shares.map((share) => Math.floor(totalDelta * share))
    const assigned = deltas.reduce((total, delta) => total + delta, 0)
    // Largest-remainder: hand the leftover bytes to the biggest service.
    let largestIndex = 0
    for (let i = 1; i < services.length; i++) {
      if (services[i].used_bytes > services[largestIndex].used_bytes) largestIndex = i
    }
    deltas[largestIndex] += totalDelta - assigned
    for (let i = 0; i < services.length; i++) {
      const service = services[i]
      service.used_bytes = Math.min(
        service.used_bytes + deltas[i],
        service.monthly_quota_bytes,
      )
    }
  }

  // --- The daily series keeps its FIXED seed window (2026-11-18 ->
  // 2026-12-01). No new calendar day is ever appended and no point is
  // dropped: only the last point's VALUE inches up, by exactly the bytes
  // this tick actually added (today's flow accumulating). Its period
  // stays 2026-12-01 forever; reloads show the identical 14-day window.
  const usedAfter = sumUsed(services)
  const appliedDelta = usedAfter - usedBefore
  const daily =
    appliedDelta > 0 && state.daily.length > 0
      ? state.daily.map((point, index) =>
          index === state.daily.length - 1
            ? { ...point, bytes_total: point.bytes_total + appliedDelta }
            : point,
        )
      : state.daily

  // --- Alerts: new one when a threshold is crossed upward; occasional flip.
  const alerts = state.alerts.map((alert) => ({ ...alert }))
  const percentAfter = (usedAfter / state.totalQuotaBytes) * 100
  const maxId = alerts.reduce((max, alert) => Math.max(max, alert.id), 0)
  const topService = [...services].sort((a, b) => b.used_bytes - a.used_bytes)[0]
  let nextId = maxId + 1
  for (const threshold of ALERT_THRESHOLDS) {
    if (percentBefore < threshold && percentAfter >= threshold) {
      alerts.push({
        id: nextId++,
        threshold_percent: threshold,
        severity: severityForThreshold(threshold),
        triggered_at: new Date().toISOString(),
        service_public_id: topService?.public_id,
      })
    }
  }
  if (alerts.length > 0 && random() < 0.1) {
    const index = Math.floor(random() * alerts.length)
    alerts[index] = { ...alerts[index], severity: flipSeverity(alerts[index].severity) }
  }

  return {
    ...state,
    services,
    daily,
    alerts,
    tick: state.tick + 1,
  }
}

// ---------------------------------------------------------------------------
// Module-level singleton: every hook on the page shares one live feed.
// ---------------------------------------------------------------------------

let singleton: LiveMockState | null = null

/** Current singleton state, seeding it from mockGet() on first use. */
export function getLiveMockState(): LiveMockState {
  if (!singleton) singleton = seedMockState()
  return singleton
}

/** Advance the shared feed by one tick and return the new state. */
export function advanceLiveMock(random?: () => number): LiveMockState {
  singleton = tickMockState(getLiveMockState(), random)
  return singleton
}

/** Reset the shared feed (tests only) so the next read re-seeds from mockGet(). */
export function resetLiveMock(): void {
  singleton = null
  stopTickerInterval()
  tickListeners.clear()
  removeTickerVisibilityListener()
}

// ---------------------------------------------------------------------------
// Central ticker: the simulation advances EXACTLY ONCE per interval no
// matter how many hooks are mounted (see the old liveMock.ts comment:
// one shared 5s timer, hooks subscribe and only READ on notification).
// ---------------------------------------------------------------------------

/** Wall-clock interval between simulation ticks (5s, same as MOCK_POLL_MS). */
export const LIVE_TICK_MS = 5000

type LiveTickListener = () => void

const tickListeners = new Set<LiveTickListener>()
let ticker: ReturnType<typeof setInterval> | null = null

function notifyTickListeners(): void {
  for (const listener of [...tickListeners]) listener()
}

function startTickerInterval(): void {
  if (ticker !== null) return
  if (typeof document !== 'undefined' && document.hidden) return
  ticker = setInterval(() => {
    advanceLiveMock()
    notifyTickListeners()
  }, LIVE_TICK_MS)
}

function stopTickerInterval(): void {
  if (ticker !== null) {
    clearInterval(ticker)
    ticker = null
  }
}

function onTickerVisibility(): void {
  if (typeof document === 'undefined') return
  if (document.hidden) {
    // Pause while hidden: no advance, no notifications.
    stopTickerInterval()
  } else {
    // Visible again: advance exactly once immediately, then restart.
    advanceLiveMock()
    notifyTickListeners()
    startTickerInterval()
  }
}

function ensureTickerVisibilityListener(): void {
  if (typeof document === 'undefined') return
  document.addEventListener('visibilitychange', onTickerVisibility)
}

function removeTickerVisibilityListener(): void {
  if (typeof document === 'undefined') return
  document.removeEventListener('visibilitychange', onTickerVisibility)
}

/**
 * Subscribe to simulation ticks. The first subscriber starts the single
 * shared 5s timer; the last unsubscribe stops it. Returns an unsubscribe
 * function. Listeners are notified after each advance (and once
 * immediately when the tab becomes visible again); they only re-read via
 * getLiveMock() — they must never call advanceLiveMock() themselves.
 */
export function subscribeLiveTick(listener: LiveTickListener): () => void {
  const first = tickListeners.size === 0
  tickListeners.add(listener)
  if (first) {
    ensureTickerVisibilityListener()
    startTickerInterval()
  }
  return () => {
    tickListeners.delete(listener)
    if (tickListeners.size === 0) {
      stopTickerInterval()
      removeTickerVisibilityListener()
    }
  }
}

/**
 * Current evolved value for any API path the pages call (same paths
 * mockGet covers). Live paths are derived from the shared simulation state;
 * every other path falls through to the static mockGet() value.
 */
export function getLiveMock(path: string): unknown {
  const state = getLiveMockState()
  const [clean, queryString] = path.split('?')
  const query = new URLSearchParams(queryString || '')

  if (clean.includes('/usage/dashboard')) {
    return {
      service: { id: state.summaryServiceId, public_id: state.summaryPublicId },
      summary: summaryFor(state),
      charts: { daily: state.daily, weekly: state.weekly, monthly: state.monthly },
      alerts: state.alerts,
    }
  }
  if (clean.includes('/usage/summary')) return summaryFor(state)
  if (clean.includes('/usage/alerts')) return { alerts: state.alerts }
  if (clean.includes('/usage/series')) {
    const granularity = query.get('granularity') || 'daily'
    if (granularity === 'weekly') return { rows: state.weekly }
    if (granularity === 'monthly') return { rows: state.monthly }
    return { rows: state.daily }
  }
  if (clean.match(/\/services\/\d+\/usage/)) {
    const id = Number(clean.split('/')[2])
    const factor = SERVICE_FACTORS[id - 1] ?? 1
    return {
      rows: state.daily.map((point) => ({
        period: point.period,
        bytes_total: Math.round(point.bytes_total * factor),
      })),
    }
  }
  if (clean.match(/\/services\/\d+$/)) {
    const id = Number(clean.split('/').pop())
    return state.services.find((service) => service.id === id) ?? mockGet(path)
  }
  if (clean.match(/\/services\/\d+\/effective-action/)) return mockGet(path)
  if (clean.includes('/services')) {
    // Merge services created after the live state was seeded (manual /
    // identifier creates) so the list never hides them behind the
    // snapshot; live values win for services the simulation tracks.
    const seeded = (mockGet('/services') as { services: ServiceItem[] }).services
    const extra: LiveService[] = seeded
      .filter((service) => !state.services.some((live) => live.id === service.id))
      .map((service) => ({ ...service, used_bytes: service.used_bytes ?? 0 }))
    return { services: [...state.services, ...extra] }
  }
  if (clean.includes('/reports/export')) return mockGet(path)
  if (clean.includes('/reports/top-consumers')) return { rows: topConsumersFor(state) }
  if (clean.includes('/reports/peak-analysis')) return peakFor(state)
  if (clean.includes('/reports')) return { rows: state.daily }
  return mockGet(path)
}
