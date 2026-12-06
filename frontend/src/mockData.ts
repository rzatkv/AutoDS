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
import { findForbiddenKeywords } from './templateSecurity'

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
  /** §5 service record fields (widgets round): interface on the device,
   * router device, shaped bandwidth (Mbps), IP range, interface type. */
  interface_on_device?: string
  router_device?: string
  shaped_bandwidth_mbps?: number | null
  ip_range?: string
  interface_type?: 'port-channel' | 'vlan' | 'ethernet'
  /** Admin-set reason when the service is seized (round 3, 2026-12-01);
   * mandatory server-side, shown to the WHMCS admin only. */
  seized_reason?: string | null
  /** Core spec (2026-12-01): when the service was provisioned on its
   * router (ISO timestamp; null/absent = never provisioned). */
  provisioned_at?: string | null
  /** Traffic basis (round 3, 2026-12-01, cascade): the service's
   * STORED basis — 'in' = download, 'out' = upload, 'total' = both,
   * 'inherit_customer' / 'inherit_group', null = no explicit basis
   * (the system default resolves it). */
  quota_direction?: 'in' | 'out' | 'total' | 'inherit_customer' | 'inherit_group' | null
  /** The RESOLVED basis actually applied to this service's usage
   * (attached by the mock's /services handler, like the backend's
   * service_to_dict). */
  traffic_basis?: TrafficBasisResolved
  /** Remaining traffic in the current period (round 3, 2026-12-01):
   * purchased − used, never below zero — the same number the panel
   * popup and the WHMCS module show, from service_to_dict. */
  remaining_bytes?: number
  /** NfSen provenance (round 3, 2026-12-01, B2 fix): which NfSen
   * server the service's consumption was read from, via its device
   * (backend service_to_dict.nfsen_consumption). Absent in the demo
   * mock — the popup only shows the line when the backend provides
   * it, never a fabricated mapping. */
  nfsen_consumption?: {
    device_id?: string | null; device_name?: string | null
    nfsen_source_id?: string | null; nfsen_source_name?: string | null
    used_bytes?: number; read_from?: string
  }
}

/** Resolved traffic basis (round 3, 2026-12-01): mirrors the
 * backend's resolve_traffic_basis() shape exactly. */
export type TrafficBasisResolved = {
  direction: 'in' | 'out' | 'total'
  basis: 'download' | 'upload' | 'both'
  resolved_from: 'service' | 'customer' | 'customer_group' | 'service_group' | 'system_default' | 'default'
  system_default?: string | null
}

export type SystemDefaultBasis = 'service_group' | 'customer' | 'download' | 'upload' | 'both'

/** The mock's system-wide default basis (Settings key
 * default_traffic_basis): initially 'service_group', like the backend. */
export let mockDefaultTrafficBasis: SystemDefaultBasis = 'service_group'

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
  { id: 1, public_id: 'ADS-SRV-2026-000001', status: 'active', package: 'DS-PRO-256', monthly_quota_bytes: gib(SERVICE_QUOTA_GIB[0]), customer: 'demo-customer-01', used_bytes: SERVICE_USED_BYTES[0], origin: 'whmcs', interface_on_device: 'Port-channel1', router_device: 'rtr-edge-01', shaped_bandwidth_mbps: 100, ip_range: '10.200.1.0/24', interface_type: 'port-channel', quota_direction: 'total' },
  { id: 2, public_id: 'ADS-SRV-2026-000002', status: 'suspended', package: 'DS-PRO-192', monthly_quota_bytes: gib(SERVICE_QUOTA_GIB[1]), customer: 'demo-customer-02', used_bytes: SERVICE_USED_BYTES[1], origin: 'whmcs', interface_on_device: 'GigabitEthernet0/1', router_device: 'rtr-core-01', shaped_bandwidth_mbps: 50, ip_range: '10.200.2.0/24', interface_type: 'ethernet', quota_direction: 'in' },
  { id: 3, public_id: 'ADS-SRV-2026-000003', status: 'active', package: 'DS-PRO-128', monthly_quota_bytes: gib(SERVICE_QUOTA_GIB[2]), customer: 'demo-customer-03', used_bytes: SERVICE_USED_BYTES[2], origin: 'whmcs', interface_on_device: 'Vlan100', router_device: 'rtr-edge-01', shaped_bandwidth_mbps: 200, ip_range: '10.200.3.0/24', interface_type: 'vlan', quota_direction: 'inherit_customer' },
  { id: 4, public_id: 'ADS-SRV-2026-000004', status: 'active', package: 'DS-STD-80', monthly_quota_bytes: gib(SERVICE_QUOTA_GIB[3]), customer: 'demo-customer-04', used_bytes: SERVICE_USED_BYTES[3], origin: 'whmcs', interface_on_device: 'GigabitEthernet0/2', router_device: 'rtr-core-01', shaped_bandwidth_mbps: 25, ip_range: '10.200.4.0/24', interface_type: 'ethernet', quota_direction: 'inherit_group' },
  { id: 5, public_id: 'ADS-SRV-2026-000005', status: 'suspended', package: 'DS-LITE-48', monthly_quota_bytes: gib(SERVICE_QUOTA_GIB[4]), customer: 'demo-customer-05', used_bytes: SERVICE_USED_BYTES[4], origin: 'whmcs', interface_on_device: 'Vlan200', router_device: 'rtr-edge-01', shaped_bandwidth_mbps: 10, ip_range: '10.200.5.0/24', interface_type: 'vlan', quota_direction: null },
  { id: 6, public_id: 'ADS-SRV-2026-000006', status: 'active', package: 'DS-PRO-320', monthly_quota_bytes: gib(SERVICE_QUOTA_GIB[5]), customer: 'demo-customer-06', used_bytes: SERVICE_USED_BYTES[5], origin: 'whmcs', interface_on_device: 'Port-channel2', router_device: 'rtr-core-01', shaped_bandwidth_mbps: 500, ip_range: '10.200.6.0/24', interface_type: 'port-channel', quota_direction: 'out' },
]

/** Used percent per service, derived from quota and used (single source). */
export function usedPercentOf(service: ServiceItem): number {
  if (!service.monthly_quota_bytes) return 0
  return Math.round(((service.used_bytes ?? 0) / service.monthly_quota_bytes) * 1000) / 10
}

/** Traffic basis cascade (round 3, 2026-12-01) — the mock mirror of
 * the backend's resolve_traffic_basis(): service explicit ->
 * customer -> customer group, service -> service group, no basis ->
 * the system default (mockDefaultTrafficBasis, initially
 * 'service_group'), nothing anywhere -> both. Direction mapping is
 * the code's: download = 'in', upload = 'out', both = 'total'.
 * NOTE: the mock's used_bytes are static seeds, NOT flow-derived, so
 * the cascade applies to the RESOLVED BASIS shown with the usage —
 * it does not recompute the seeded numbers. */
const MOCK_BASIS_TO_DIRECTION = { download: 'in', upload: 'out', both: 'total' } as const
export function resolveMockTrafficBasis(service: ServiceItem): TrafficBasisResolved {
  const explicit = service.quota_direction ?? null
  if (explicit === 'in' || explicit === 'out' || explicit === 'total') {
    return { direction: explicit, basis: explicit === 'in' ? 'download' : explicit === 'out' ? 'upload' : 'both', resolved_from: 'service', system_default: null }
  }
  const customer = customers.find((c) => service.customer === `demo-customer-0${c.id}`)
  const fromCustomer = (): TrafficBasisResolved => {
    if (!customer) return { direction: 'total', basis: 'both', resolved_from: 'default', system_default: null }
    const basis = (customer as { traffic_basis?: string }).traffic_basis ?? 'both'
    if (basis === 'download' || basis === 'upload' || basis === 'both') {
      return { direction: MOCK_BASIS_TO_DIRECTION[basis], basis, resolved_from: 'customer', system_default: null }
    }
    if (basis === 'inherit_group') {
      const group = mockCustomerGroups.find((g) => g.member_ids.includes(customer.id))
      const groupBasis = (group as { traffic_basis?: string } | undefined)?.traffic_basis ?? 'both'
      if (groupBasis === 'download' || groupBasis === 'upload' || groupBasis === 'both') {
        return { direction: MOCK_BASIS_TO_DIRECTION[groupBasis], basis: groupBasis, resolved_from: 'customer_group', system_default: null }
      }
    }
    return { direction: 'total', basis: 'both', resolved_from: 'default', system_default: null }
  }
  const fromServiceGroup = (systemDefault: string | null): TrafficBasisResolved => {
    const group = mockGroups.find((g) => g.member_ids.includes(Number(service.id)))
    if (!group) {
      // No membership (or an inactive/deleted group): nothing to
      // inherit from — the default, like the backend resolver.
      return { direction: 'total', basis: 'both', resolved_from: 'default', system_default: systemDefault }
    }
    const groupBasis = (group as { traffic_basis?: string }).traffic_basis ?? 'both'
    if (groupBasis === 'download' || groupBasis === 'upload' || groupBasis === 'both') {
      return { direction: MOCK_BASIS_TO_DIRECTION[groupBasis], basis: groupBasis, resolved_from: 'service_group', system_default: systemDefault }
    }
    return { direction: 'total', basis: 'both', resolved_from: 'default', system_default: systemDefault }
  }
  if (explicit === 'inherit_customer') return fromCustomer()
  if (explicit === 'inherit_group') return fromServiceGroup(null)
  const systemDefault = mockDefaultTrafficBasis
  if (systemDefault === 'download' || systemDefault === 'upload' || systemDefault === 'both') {
    return { direction: MOCK_BASIS_TO_DIRECTION[systemDefault], basis: systemDefault, resolved_from: 'system_default', system_default: systemDefault }
  }
  if (systemDefault === 'customer') {
    const resolved = fromCustomer()
    return { ...resolved, system_default: systemDefault }
  }
  return fromServiceGroup(systemDefault)
}

/** A service row as the /services handler returns it: with the
 * resolved traffic basis attached, like service_to_dict — plus the
 * remaining traffic (purchased − used, never below zero), the same
 * number the panel popup and the WHMCS module show. */
export function serviceRowWithBasis(service: ServiceItem): ServiceItem {
  const used = service.used_bytes ?? 0
  return {
    ...service,
    traffic_basis: resolveMockTrafficBasis(service),
    remaining_bytes: Math.max(0, (service.monthly_quota_bytes ?? 0) - used),
  }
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

type MockNfsenSource = {
  id: number; uuid: string; name: string; flow_version: string; is_active: boolean
  collector: string; bytes_total: number; connection_type: string
  last_pull_at: string | null; last_pull_derived: boolean
}
let nfsenSources: MockNfsenSource[] = [
  // Round 3: uuid is the canonical identity for device assignment;
  // last_pull_at is MOCK here (derived from the demo traffic data —
  // no real NfSen puller exists in the demo), marked derived so the
  // UI never presents it as a puller heartbeat. edge-src-01 has
  // never pulled (null exercises the "never pulled" state).
  { id: 1, uuid: '11111111-1111-4111-8111-111111111111', name: 'lab-src-01', flow_version: 'v9', is_active: true, collector: '127.0.0.1:2055', bytes_total: NFSEN_TRAFFIC_BYTES[0], connection_type: 'NetFlow', last_pull_at: '2026-12-01T07:55:00Z', last_pull_derived: true },
  { id: 2, uuid: '22222222-2222-4222-8222-222222222222', name: 'lab-src-02', flow_version: 'v9', is_active: true, collector: '127.0.0.1:2056', bytes_total: NFSEN_TRAFFIC_BYTES[1], connection_type: 'NetFlow', last_pull_at: '2026-12-01T07:50:00Z', last_pull_derived: true },
  { id: 3, uuid: '33333333-3333-4333-8333-333333333333', name: 'edge-src-01', flow_version: 'v5', is_active: true, collector: '10.200.0.20:2055', bytes_total: NFSEN_TRAFFIC_BYTES[2], connection_type: 'NetFlow', last_pull_at: null, last_pull_derived: false },
]
let nextSourceId = 4
// Shell templates, one per device model + action (dedup-ux round §9):
// `model`/`action`/`enabled`/`content` are the new contract; the old
// fields (name/purpose/version/status/device_type/variables) are kept
// so existing views/tests keep working.
export type CommandTemplate = {
  id: number; name: string; purpose: string; purpose_fa?: string; purpose_en?: string; version: number; status: string
  device_type: string; variables: string
  model: string; action: string; enabled: boolean; content: string
}
let templates: CommandTemplate[] = [
  { id: 1, name: 'AUTODS-THROTTLE', purpose: 'quota throttle', purpose_fa: 'محدودیت سهمیه', purpose_en: 'quota throttle', version: 1, status: 'approved', device_type: 'cisco_ios', variables: 'service_id, quota_bytes', model: 'cisco_ios', action: 'throttle', enabled: true, content: 'tc class change dev {iface} parent 1: classid 1:10 htb rate 10mbit ceil 10mbit # service {service_id}' },
  { id: 2, name: 'AUTODS-SUSPEND', purpose: 'quota suspend', purpose_fa: 'تعلیق سهمیه', purpose_en: 'quota suspend', version: 2, status: 'approved', device_type: 'cisco_ios', variables: 'service_id', model: 'cisco_ios', action: 'suspend', enabled: true, content: 'tc qdisc add dev {iface} root netem loss 100% # service {service_id}' },
  { id: 3, name: 'AUTODS-RESUME', purpose: 'quota resume', purpose_fa: 'از سرگیری سهمیه', purpose_en: 'quota resume', version: 1, status: 'approved', device_type: 'cisco_ios', variables: 'service_id', model: 'cisco_ios', action: 'resume', enabled: true, content: 'tc qdisc del dev {iface} root # service {service_id}' },
  { id: 4, name: 'AUTODS-NOTIFY', purpose: 'quota notice', purpose_fa: 'اطلاع‌رسانی سهمیه', purpose_en: 'quota notice', version: 3, status: 'draft', device_type: 'cisco_ios', variables: 'service_id, quota_percent', model: 'cisco_ios', action: 'notify', enabled: false, content: 'echo "quota {quota_percent}% reached" # service {service_id}' },
]
let nextTemplateId = 5
// Shell execution log (mock): dry-run + executed template runs, newest first.
type ShellExecution = {
  id: number; template: string; device: string; service: string
  mode: string; status: string; created_at: string
  /** Core spec (2026-12-01): demo-mock runs are SIMULATED — no device
   * was ever contacted. The full (simulated) shell output rides here. */
  simulated?: boolean; output?: string
}
const shellExecutions: ShellExecution[] = [
  { id: 1, template: 'AUTODS-THROTTLE', device: 'rtr-edge-01', service: 'ADS-SRV-2026-000003', mode: 'dry_run', status: 'ok', created_at: '2026-11-26T09:44:00Z' },
  { id: 2, template: 'AUTODS-SUSPEND', device: 'rtr-edge-01', service: 'ADS-SRV-2026-000002', mode: 'execute', status: 'ok', created_at: '2026-11-25T10:02:00Z' },
  { id: 3, template: 'AUTODS-NOTIFY', device: 'rtr-core-01', service: 'ADS-SRV-2026-000004', mode: 'dry_run', status: 'failed', created_at: '2026-11-26T09:45:00Z' },
]
let policies = [
  { id: 1, name: 'Quota-80', name_fa: 'سهمیه ۸۰٪', name_en: 'Quota-80', action: 'throttle', quota_percent_trigger: 80, is_active: true, template_version_id: null as number | null, release_template_version_id: null as number | null },
  { id: 2, name: 'Quota-95', name_fa: 'سهمیه ۹۵٪', name_en: 'Quota-95', action: 'throttle', quota_percent_trigger: 95, is_active: true, template_version_id: null as number | null, release_template_version_id: null as number | null },
  { id: 3, name: 'Quota-100', name_fa: 'سهمیه ۱۰۰٪', name_en: 'Quota-100', action: 'suspend', quota_percent_trigger: 100, is_active: true, template_version_id: null as number | null, release_template_version_id: null as number | null },
  { id: 4, name: 'Night-Window', name_fa: 'پنجرهٔ شبانه', name_en: 'Night-Window', action: 'notify', quota_percent_trigger: 50, is_active: false, template_version_id: null as number | null, release_template_version_id: null as number | null },
]
let nextPolicyId = 5

/** Core spec (2026-12-01): split "GigabitEthernet0/1" into
 * ("GigabitEthernet", "0/1") for the provision/release shells —
 * the same split as the backend's ssh_executor.split_interface. */
function splitMockInterface(iface: string): [string, string] {
  const match = /^([A-Za-z][A-Za-z-]*)\s*([0-9][0-9/]*(?:\.[0-9]+)?)$/.exec((iface || '').trim())
  return match ? [match[1], match[2]] : ['', (iface || '').trim()]
}

type MockDevice = {
  id: number; hostname: string; role: string; address: string; status: string
  mgmt_port: number; nfsen_source_id: string | null
  ssh_username: string | null; credential_set: boolean
}
let devices: MockDevice[] = [
  // Round 3: each device is assigned its own NfSen server
  // (nfsen_source_id = the server's uuid). ssh_username is shown;
  // the password is NEVER stored in mock state (credential_set is
  // presence-only, exactly like the real backend).
  { id: 1, hostname: 'srv-01', role: 'router', address: '10.200.0.11', status: 'active', mgmt_port: 22, nfsen_source_id: '11111111-1111-4111-8111-111111111111', ssh_username: 'netops', credential_set: true },
  { id: 2, hostname: 'sw-01', role: 'switch', address: '10.200.0.12', status: 'active', mgmt_port: 22, nfsen_source_id: '22222222-2222-4222-8222-222222222222', ssh_username: 'netops', credential_set: true },
  { id: 3, hostname: 'ilo-01', role: 'ilo', address: '10.200.0.13', status: 'suspended', mgmt_port: 22, nfsen_source_id: null, ssh_username: null, credential_set: false },
  { id: 4, hostname: 'fw-01', role: 'firewall', address: '10.200.0.14', status: 'active', mgmt_port: 22, nfsen_source_id: '33333333-3333-4333-8333-333333333333', ssh_username: null, credential_set: false },
  { id: 5, hostname: 'srv-02', role: 'router', address: '10.200.0.15', status: 'active', mgmt_port: 22, nfsen_source_id: '11111111-1111-4111-8111-111111111111', ssh_username: null, credential_set: false },
  { id: 6, hostname: 'mon-01', role: 'monitor', address: '10.200.0.16', status: 'active', mgmt_port: 22, nfsen_source_id: null, ssh_username: null, credential_set: false },
]
let nextDeviceId = 7

let admins = [
  { id: 1, username: 'admin', email: 'admin@autods.local', full_name: 'Admin', full_name_fa: 'مدیر', full_name_en: 'Admin', role: 'super_admin', is_active: true },
  { id: 2, username: 'ops', email: 'ops@autods.local', full_name: 'Ops', full_name_fa: 'عملیات', full_name_en: 'Ops', role: 'operator', is_active: true },
  { id: 3, username: 'viewer', email: 'viewer@autods.local', full_name: 'Viewer', full_name_fa: 'بیننده', full_name_en: 'Viewer', role: 'viewer', is_active: false },
  { id: 4, username: 'billing', email: 'billing@autods.local', full_name: 'Billing', full_name_fa: 'مالی', full_name_en: 'Billing', role: 'operator', is_active: true },
  { id: 5, username: 'auditor', email: 'auditor@autods.local', full_name: 'Auditor', full_name_fa: 'حسابرس', full_name_en: 'Auditor', role: 'viewer', is_active: true },
]
let nextAdminId = 6

function seedMockAdmins(): typeof admins {
  return [
    { id: 1, username: 'admin', email: 'admin@autods.local', full_name: 'Admin', full_name_fa: 'مدیر', full_name_en: 'Admin', role: 'super_admin', is_active: true },
    { id: 2, username: 'ops', email: 'ops@autods.local', full_name: 'Ops', full_name_fa: 'عملیات', full_name_en: 'Ops', role: 'operator', is_active: true },
    { id: 3, username: 'viewer', email: 'viewer@autods.local', full_name: 'Viewer', full_name_fa: 'بیننده', full_name_en: 'Viewer', role: 'viewer', is_active: false },
    { id: 4, username: 'billing', email: 'billing@autods.local', full_name: 'Billing', full_name_fa: 'مالی', full_name_en: 'Billing', role: 'operator', is_active: true },
    { id: 5, username: 'auditor', email: 'auditor@autods.local', full_name: 'Auditor', full_name_fa: 'حسابرس', full_name_en: 'Auditor', role: 'viewer', is_active: true },
  ]
}

const auditLogs = [
  { id: 1, actor: 'admin', action: 'login', target: 'console', target_fa: 'کنسول', target_en: 'console', created_at: '2026-11-24T09:00:00Z' },
  { id: 2, actor: 'admin', action: 'policy_toggle', target: 'Quota-80', target_fa: 'سهمیه ۸۰٪', target_en: 'Quota-80', created_at: '2026-11-24T09:12:00Z' },
  { id: 3, actor: 'ops', action: 'dry_run', target: 'AUTODS-THROTTLE', target_fa: 'AUTODS-THROTTLE', target_en: 'AUTODS-THROTTLE', created_at: '2026-11-24T10:05:00Z' },
  { id: 4, actor: 'ops', action: 'login', target: 'console', target_fa: 'کنسول', target_en: 'console', created_at: '2026-11-25T08:41:00Z' },
  { id: 5, actor: 'admin', action: 'service_create', target: 'ADS-SRV-2026-000006', target_fa: 'ADS-SRV-2026-000006', target_en: 'ADS-SRV-2026-000006', created_at: '2026-11-25T09:20:00Z' },
  { id: 6, actor: 'admin', action: 'template_approve', target: 'AUTODS-SUSPEND', target_fa: 'AUTODS-SUSPEND', target_en: 'AUTODS-SUSPEND', created_at: '2026-11-25T10:02:00Z' },
  { id: 7, actor: 'billing', action: 'policy_create', target: 'Night-Window', target_fa: 'پنجرهٔ شبانه', target_en: 'Night-Window', created_at: '2026-11-26T13:15:00Z' },
  { id: 8, actor: 'ops', action: 'notification_send', target: 'quota 50% reached', target_fa: 'سهمیه به ۵۰٪ رسید', target_en: 'quota 50% reached', created_at: '2026-11-26T14:40:00Z' },
  { id: 9, actor: 'admin', action: 'settings_update', target: 'alert_thresholds', target_fa: 'alert_thresholds', target_en: 'alert_thresholds', created_at: '2026-11-27T11:00:00Z' },
  { id: 10, actor: 'ops', action: 'logout', target: 'console', target_fa: 'کنسول', target_en: 'console', created_at: '2026-11-27T17:30:00Z' },
]

const systemLogs = [
  { id: 1, level: 'info', message: 'usage collection finished', message_fa: 'جمع‌آوری مصرف به پایان رسید', message_en: 'usage collection finished', created_at: '2026-11-24T00:05:00Z' },
  { id: 2, level: 'warning', message: 'nfsen source lab-src-01 slow response', message_fa: 'منبع NfSen lab-src-01 کند پاسخ داد', message_en: 'nfsen source lab-src-01 slow response', created_at: '2026-11-24T01:20:00Z' },
  { id: 3, level: 'error', message: 'notification retry 2/6 for alert 2', message_fa: 'تلاش دوبارهٔ اعلان ۲ از ۶ برای هشدار ۲', message_en: 'notification retry 2/6 for alert 2', created_at: '2026-11-24T02:40:00Z' },
  { id: 4, level: 'info', message: 'daily rollup finished for 6 services', message_fa: 'جمع‌بندی روزانه برای ۶ سرویس به پایان رسید', message_en: 'daily rollup finished for 6 services', created_at: '2026-11-25T00:05:00Z' },
  { id: 5, level: 'info', message: 'policy Quota-50 evaluated: 3 matches', message_fa: 'سیاست سهمیه ۵۰٪ ارزیابی شد: ۳ تطابق', message_en: 'policy Quota-50 evaluated: 3 matches', created_at: '2026-11-25T00:12:00Z' },
  { id: 6, level: 'warning', message: 'nfsen source edge-src-01 missed 2 windows', message_fa: 'منبع NfSen edge-src-01 دو پنجره را از دست داد', message_en: 'nfsen source edge-src-01 missed 2 windows', created_at: '2026-11-25T03:10:00Z' },
  { id: 7, level: 'error', message: 'command template AUTODS-NOTIFY dry-run failed validation', message_fa: 'اعتبارسنجی اجرای آزمایشی شل AUTODS-NOTIFY ناموفق بود', message_en: 'command template AUTODS-NOTIFY dry-run failed validation', created_at: '2026-11-26T09:44:00Z' },
  { id: 8, level: 'info', message: 'backup completed, 30 day retention applied', message_fa: 'پشتیبان‌گیری کامل شد؛ نگهداری ۳۰ روزه اعمال شد', message_en: 'backup completed, 30 day retention applied', created_at: '2026-11-26T04:00:00Z' },
  { id: 9, level: 'warning', message: 'service ADS-SRV-2026-000004 reached 50% quota', message_fa: 'سرویس ADS-SRV-2026-000004 به ۵۰٪ سهمیه رسید', message_en: 'service ADS-SRV-2026-000004 reached 50% quota', created_at: '2026-11-26T09:05:00Z' },
  { id: 10, level: 'info', message: 'weekly rollup finished for 6 services', message_fa: 'جمع‌بندی هفتگی برای ۶ سرویس به پایان رسید', message_en: 'weekly rollup finished for 6 services', created_at: '2026-11-27T00:05:00Z' },
]

const notificationChannels = [
  { id: 1, kind: 'email', is_active: true },
  { id: 2, kind: 'telegram', is_active: true },
  { id: 3, kind: 'sms', is_active: false },
  { id: 4, kind: 'webhook', is_active: true },
]

const notificationHistory = [
  { id: 1, channel: 'email', subject: 'quota 50% reached', subject_fa: 'سهمیه به ۵۰٪ رسید', subject_en: 'quota 50% reached', status: 'sent', created_at: '2026-11-21T10:00:00Z' },
  { id: 2, channel: 'telegram', subject: 'quota 50% reached', subject_fa: 'سهمیه به ۵۰٪ رسید', subject_en: 'quota 50% reached', status: 'sent', created_at: '2026-11-21T10:01:00Z' },
  { id: 3, channel: 'sms', subject: 'quota 50% reached', subject_fa: 'سهمیه به ۵۰٪ رسید', subject_en: 'quota 50% reached', status: 'failed', created_at: '2026-11-22T08:30:00Z' },
  { id: 4, channel: 'webhook', subject: 'quota 50% reached', subject_fa: 'سهمیه به ۵۰٪ رسید', subject_en: 'quota 50% reached', status: 'sent', created_at: '2026-11-22T08:15:00Z' },
  { id: 5, channel: 'email', subject: 'quota 50% reached', subject_fa: 'سهمیه به ۵۰٪ رسید', subject_en: 'quota 50% reached', status: 'sent', created_at: '2026-11-23T14:40:00Z' },
  { id: 6, channel: 'telegram', subject: 'quota 50% reached', subject_fa: 'سهمیه به ۵۰٪ رسید', subject_en: 'quota 50% reached', status: 'sent', created_at: '2026-11-24T09:05:00Z' },
  { id: 7, channel: 'sms', subject: 'quota 50% reached', subject_fa: 'سهمیه به ۵۰٪ رسید', subject_en: 'quota 50% reached', status: 'failed', created_at: '2026-11-24T09:06:00Z' },
  { id: 8, channel: 'email', subject: 'weekly usage report', subject_fa: 'گزارش هفتگی مصرف', subject_en: 'weekly usage report', status: 'sent', created_at: '2026-11-25T08:00:00Z' },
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
  { id: 1, whmcs_client_id: 810001, display_name: 'Demo Customer 01', display_name_fa: 'مشتری نمایشی ۰۱', display_name_en: 'Demo Customer 01', full_name: 'Demo Customer 01', full_name_fa: 'مشتری نمایشی ۰۱', full_name_en: 'Demo Customer 01', email: 'customer01@example.test', mobile: '09120000001', birth_date: '1990-05-14', whmcs_user_id: 810001, created_at: '2026-11-21T08:00:00Z', status: 'active', traffic_basis: 'upload' },
  { id: 2, whmcs_client_id: 810002, display_name: 'Demo Customer 02', display_name_fa: 'مشتری نمایشی ۰۲', display_name_en: 'Demo Customer 02', full_name: 'Demo Customer 02', full_name_fa: 'مشتری نمایشی ۰۲', full_name_en: 'Demo Customer 02', email: 'customer02@example.test', mobile: '09120000002', birth_date: '1985-11-02', whmcs_user_id: 810002, created_at: '2026-11-22T08:00:00Z', status: 'suspended', traffic_basis: 'download' },
  { id: 3, whmcs_client_id: 810003, display_name: 'Demo Customer 03', display_name_fa: 'مشتری نمایشی ۰۳', display_name_en: 'Demo Customer 03', full_name: 'Demo Customer 03', full_name_fa: 'مشتری نمایشی ۰۳', full_name_en: 'Demo Customer 03', email: 'customer03@example.test', mobile: '09120000003', birth_date: '1998-03-21', whmcs_user_id: 810003, created_at: '2026-11-23T08:00:00Z', status: 'active', traffic_basis: 'both' },
  { id: 4, whmcs_client_id: 810004, display_name: 'Demo Customer 04', display_name_fa: 'مشتری نمایشی ۰۴', display_name_en: 'Demo Customer 04', full_name: 'Demo Customer 04', full_name_fa: 'مشتری نمایشی ۰۴', full_name_en: 'Demo Customer 04', email: 'customer04@example.test', mobile: '09120000004', birth_date: '1979-08-30', whmcs_user_id: 810004, created_at: '2026-11-24T08:00:00Z', status: 'active', traffic_basis: 'inherit_group' },
  { id: 5, whmcs_client_id: 810005, display_name: 'Demo Customer 05', display_name_fa: 'مشتری نمایشی ۰۵', display_name_en: 'Demo Customer 05', full_name: 'Demo Customer 05', full_name_fa: 'مشتری نمایشی ۰۵', full_name_en: 'Demo Customer 05', email: 'customer05@example.test', mobile: '09120000005', birth_date: '1995-01-17', whmcs_user_id: 810005, created_at: '2026-11-25T08:00:00Z', status: 'suspended', traffic_basis: 'both' },
  { id: 6, whmcs_client_id: 810006, display_name: 'Demo Customer 06', display_name_fa: 'مشتری نمایشی ۰۶', display_name_en: 'Demo Customer 06', full_name: 'Demo Customer 06', full_name_fa: 'مشتری نمایشی ۰۶', full_name_en: 'Demo Customer 06', email: 'customer06@example.test', mobile: '09120000006', birth_date: '1988-06-25', whmcs_user_id: 810006, created_at: '2026-11-26T08:00:00Z', status: 'active', traffic_basis: 'download' },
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
    services: owned.map((s) => {
      const group = groupForService(Number(s.id))
      return {
        public_id: s.public_id, package: s.package, status: s.status,
        monthly_quota_bytes: s.monthly_quota_bytes, used_bytes: s.used_bytes ?? 0,
        used_percent: usedPercentOf(s), service_group: group?.name ?? null,
        service_group_fa: group ? (group.name_fa ?? group.name) : null,
        service_group_en: group ? (group.name_en ?? group.name) : null,
        quota_direction: s.quota_direction ?? null, traffic_basis: resolveMockTrafficBasis(s),
      }
    }),
  }
}

// Service groups (mock): one group per service at most; a group's
// default policy is the fallback for members without their own action.
// Demo-data language: name/description carry fa/en variants (see the
// demo-data language block above mockGet); user-created rows set both
// variants to the typed value, so they render as typed in both languages.
type MockGroup = { id: number; name: string; name_fa?: string; name_en?: string; description: string; description_fa?: string; description_en?: string; default_policy_id: number | null; member_ids: number[]; action_type: string; traffic_basis: 'download' | 'upload' | 'both' }
let mockGroups: MockGroup[] = [
  { id: 1, name: 'Group-A', name_fa: 'گروه الف', name_en: 'Group-A', description: 'High-traffic services', description_fa: 'سرویس‌های پرمصرف', description_en: 'High-traffic services', default_policy_id: 3, member_ids: [1, 3], action_type: 'suspend', traffic_basis: 'upload' },
  { id: 2, name: 'Group-B', name_fa: 'گروه ب', name_en: 'Group-B', description: 'Standard services', description_fa: 'سرویس‌های استاندارد', description_en: 'Standard services', default_policy_id: null, member_ids: [2], action_type: 'throttle', traffic_basis: 'download' },
]
let nextGroupId = 3

function groupForService(serviceId: number): MockGroup | undefined {
  return mockGroups.find((g) => g.member_ids.includes(serviceId))
}

function groupRow(group: MockGroup) {
  const policy = policies.find((p) => p.id === group.default_policy_id)
  return {
    id: group.id, name: group.name, name_fa: group.name_fa ?? group.name, name_en: group.name_en ?? group.name,
    description: group.description, description_fa: group.description_fa ?? group.description, description_en: group.description_en ?? group.description,
    default_policy_id: group.default_policy_id,
    default_policy_name: policy ? policy.name : null,
    default_policy_name_fa: policy ? (policy.name_fa ?? policy.name) : null,
    default_policy_name_en: policy ? (policy.name_en ?? policy.name) : null,
    action_type: group.action_type,
    traffic_basis: group.traffic_basis,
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
// Built-in panel display name (round 3, item J) — mirrors the backend
// defaults in core.services_round: the fa name shows only when the UI
// is Persian, the en name in every other locale. Empty stored values
// fall back to these.
export const DEFAULT_PANEL_NAME_FA = 'سامانه پایش ترافیک AutoDS'
export const DEFAULT_PANEL_NAME_EN = 'AutoDS Traffic Monitoring System'
let mockSiteSettings = {
  panel_domain: 'https://rzatkv.github.io/AutoDS/',
  panel_name_fa: '',
  panel_name_en: '',
}

// Per-admin preferences (GET/PUT /users/me/preferences): theme +
// calendar system + weather location. The weather fields default to
// Tehran (user, 2026-12-02) so the demo admin profile gets Tehran
// until a city of their own is picked.
let mockMyPreferences = {
  admin_id: 1,
  theme_mode: 'auto',
  theme_preset: 'default',
  theme_custom: { accent: '#6D5DF6', accent2: '#5A48E8', bg: '#FFFFFF', surface: '#FFFFFF' },
  calendar_system: 'jalali',
  // Animation settings (user, 2026-12-04): per-admin toggles, all ON
  // by default — missing keys degrade to ON (see animationPrefs.ts).
  // Scope (user, 2026-12-06): 'global' (default) means the shared
  // global set below applies to everyone; 'per_admin' means this
  // row's own set. The mock mirrors the backend contract: GET
  // returns the EFFECTIVE parts, a parts PUT routes by scope, and a
  // scope-only PUT touches neither store (both sets preserved).
  animation_scope: 'global' as 'global' | 'per_admin',
  animation_parts: {
    sway: true, clouds: true, particles: true, precipitation: true,
    aurora: true, celestial: true, accents: true, accentCycle: true, loginOrbs: true, loginHero: true,
  },
  weather_city: 'Tehran' as string | null,
  weather_country: 'Iran' as string | null,
  weather_latitude: 35.6892 as number | null,
  weather_longitude: 51.389 as number | null,
}

// Shared global animation set (scope, user 2026-12-06): the one set
// every user sees while animation_scope is 'global'. All ON by
// default, like the personal set; reset with the rest of the mock.
let mockGlobalAnimationParts = {
  sway: true, clouds: true, particles: true, precipitation: true,
  aurora: true, celestial: true, accents: true, accentCycle: true, loginOrbs: true, loginHero: true,
}

// Default weather location (GET /settings/weather, PUT
// /settings/weather/update): the main admin's default city. Tehran
// initially (user, 2026-12-02).
let mockWeatherDefault = {
  city: 'Tehran',
  country: 'Iran',
  latitude: 35.6892,
  longitude: 51.389,
}

// Multi-provider weather (user, 2026-12-02): the system-level
// provider + key. Demo/mock mode uses mock data — no real keys. The
// stored key itself never leaves this module; only has_key + the
// last-4 hint are returned, like the backend.
let mockWeatherProvider = {
  provider: 'open-meteo',
  has_key: false,
  key_hint: null as string | null,
  key: '',
}

// Demo roles + permissions (§11), integration settings (§12), managed
// languages (§13) and connected accounts (§18) — mock only, session-local.
// Shapes mirror the real backend (core/api_views_new.py + round2_urls.py):
// roles carry permission CODES; settings GETs return only *_configured
// booleans for secrets, never values. Permission codes mirror the
// backend's with_perm() set.
export const MOCK_PERMISSION_CODES = [
  'admins.manage', 'admins.create', 'admins.update', 'admins.delete',
  'audit.read', 'nfsen.read', 'nfsen.write',
  'policies.read', 'policies.write', 'reports.read', 'roles.read',
  'roles.write', 'services.read', 'services.write', 'settings.manage',
  'templates.execute', 'templates.read', 'templates.write',
  'usage.read', 'usage.write',
] as const

const mockPermissionsList = MOCK_PERMISSION_CODES.map((code, i) => ({
  id: i + 1, code, description: code,
}))

// Current admin for permission-gated mock writes (round 3, item 9).
// Default is the demo super_admin; tests switch it to a limited admin
// to prove the UI gating AND the mock's server-side-style rejection
// (the mock mirrors the backend: admins.manage implies the granular
// admins.create / admins.update / admins.delete codes).
let mockCurrentMe: { id: number; roles: string[]; permissions: string[] } = {
  id: 1, roles: ['super_admin'], permissions: [],
}
/** Switch the mock's current admin (tests only). */
export function setMockCurrentMe(roles: string[], permissions: string[]): void {
  mockCurrentMe = { id: 1, roles, permissions }
}
function mockHasPerm(code: string): boolean {
  return mockCurrentMe.roles.includes('super_admin')
    || mockCurrentMe.permissions.includes(code)
}
function mockCanAdmin(code: string): boolean {
  return mockHasPerm(code) || mockHasPerm('admins.manage')
}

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
export const WEBHOOK_EVENTS = ['usage.push', 'service.created', 'service.suspended', 'service.terminated', 'traffic.purchased'] as const
// Inbound events the backend accepts from WHMCS (core/models.py
// INBOUND_WEBHOOK_EVENTS) — a different set from the outbound one; the
// frontend used to offer the outbound list on both sides, which the
// backend silently dropped (it only reads accepted_events).
export const INBOUND_WEBHOOK_EVENTS = ['service.purchased', 'service.cancelled', 'service.suspended', 'client.updated'] as const

// Webhook settings, both directions (brief §9 item 17, user 2026-11-30
// 16:07): outbound AutoDS -> WHMCS and inbound WHMCS -> AutoDS. The
// stored shape mirrors the backend contract exactly (GET
// /settings/webhooks): outbound {enabled, url, secret, secret_configured,
// events}, inbound {enabled, secret, secret_configured, accepted_events,
// endpoint_url} — secrets are write-only (read returns null + the
// *_configured flag, never the value) and there is NO server-side
// regenerate: a new secret is generated client-side and PUT as `secret`.
// The inbound receiving URL is server-derived (panel domain +
// /api/v1/webhooks/inbound) and is computed on read, never stored.
let mockWebhooksSettings = {
  enabled: true, url: 'https://whmcs.example.com/hooks/autods',
  events: ['usage.push', 'traffic.purchased'], secret_configured: true,
  outbound: {
    enabled: true, url: 'https://whmcs.example.com/hooks/autods',
    secret_configured: true, events: ['usage.push', 'traffic.purchased'],
  },
  inbound: {
    enabled: true, secret_configured: false,
    accepted_events: ['service.purchased', 'client.updated'],
  },
}
function webhooksOut(): Record<string, unknown> {
  const endpointUrl = `${mockSiteSettings.panel_domain.replace(/\/+$/, '')}/api/v1/webhooks/inbound`
  return {
    outbound: { ...mockWebhooksSettings.outbound, secret: null },
    inbound: { ...mockWebhooksSettings.inbound, secret: null, endpoint_url: endpointUrl },
  }
}

// Webhook delivery log, both directions (brief §9 item 17). Shape
// mirrors the backend serializer: {items: [{id, direction, event,
// target_or_source, status, attempts, created_at}]}.
export type MockWebhookDelivery = {
  id: number; direction: 'outbound' | 'inbound'; event: string
  status: 'delivered' | 'failed' | 'pending'; attempts: number
  created_at: string; target_or_source: string
}
let mockWebhookDeliveries: MockWebhookDelivery[] = [
  { id: 1, direction: 'outbound', event: 'usage.push', status: 'delivered', attempts: 1, created_at: '2026-11-30T10:00:00Z', target_or_source: 'https://whmcs.example.com/hooks/autods' },
  { id: 2, direction: 'outbound', event: 'traffic.purchased', status: 'delivered', attempts: 1, created_at: '2026-11-30T09:30:00Z', target_or_source: 'https://whmcs.example.com/hooks/autods' },
  { id: 3, direction: 'outbound', event: 'service.suspended', status: 'failed', attempts: 3, created_at: '2026-11-30T08:15:00Z', target_or_source: 'https://whmcs.example.com/hooks/autods' },
  { id: 4, direction: 'outbound', event: 'service.terminated', status: 'pending', attempts: 1, created_at: '2026-11-30T07:00:00Z', target_or_source: 'https://whmcs.example.com/hooks/autods' },
  { id: 5, direction: 'inbound', event: 'service.purchased', status: 'delivered', attempts: 1, created_at: '2026-11-30T10:05:00Z', target_or_source: '/api/v1/webhooks/inbound' },
  { id: 6, direction: 'inbound', event: 'service.cancelled', status: 'delivered', attempts: 2, created_at: '2026-11-30T09:45:00Z', target_or_source: '/api/v1/webhooks/inbound' },
  { id: 7, direction: 'inbound', event: 'client.updated', status: 'failed', attempts: 3, created_at: '2026-11-30T09:00:00Z', target_or_source: '/api/v1/webhooks/inbound' },
  { id: 8, direction: 'inbound', event: 'service.suspended', status: 'delivered', attempts: 1, created_at: '2026-11-30T08:30:00Z', target_or_source: '/api/v1/webhooks/inbound' },
]
let nextWebhookDeliveryId = 9
let mockSocialLoginSettings = {
  telegram_enabled: false, telegram_bot_username: '', telegram_bot_token_configured: false,
  google_enabled: false, google_client_id: '', google_client_secret_configured: false,
}
let mockCaptchaSettings = {
  // Custom (offline, no keys) captcha is ON by default so the login
  // page shows a challenge; the admin can turn it off in Settings.
  enabled: true, provider: 'custom', recaptcha_site_key: '', recaptcha_secret_configured: false,
  custom_models: ['math', 'text', 'reverse'] as string[],
}
// Demo captcha challenge (GAP 2): single-use, math only — the mock
// mirrors the backend (challenge minted server-side, answer never
// sent to the page; the mock login enforces it like the real one).
let mockCaptchaChallenge: { id: string; answer: string } | null = null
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
  mockWebhooksSettings = {
    enabled: true, url: 'https://whmcs.example.com/hooks/autods',
    events: ['usage.push', 'traffic.purchased'], secret_configured: true,
    outbound: {
      enabled: true, url: 'https://whmcs.example.com/hooks/autods',
      secret_configured: true, events: ['usage.push', 'traffic.purchased'],
    },
    inbound: {
      enabled: true, secret_configured: false,
      accepted_events: ['service.purchased', 'client.updated'],
    },
  }
  mockWebhookDeliveries = [
    { id: 1, direction: 'outbound', event: 'usage.push', status: 'delivered', attempts: 1, created_at: '2026-11-30T10:00:00Z', target_or_source: 'https://whmcs.example.com/hooks/autods' },
    { id: 2, direction: 'outbound', event: 'traffic.purchased', status: 'delivered', attempts: 1, created_at: '2026-11-30T09:30:00Z', target_or_source: 'https://whmcs.example.com/hooks/autods' },
    { id: 3, direction: 'outbound', event: 'service.suspended', status: 'failed', attempts: 3, created_at: '2026-11-30T08:15:00Z', target_or_source: 'https://whmcs.example.com/hooks/autods' },
    { id: 4, direction: 'outbound', event: 'service.terminated', status: 'pending', attempts: 1, created_at: '2026-11-30T07:00:00Z', target_or_source: 'https://whmcs.example.com/hooks/autods' },
    { id: 5, direction: 'inbound', event: 'service.purchased', status: 'delivered', attempts: 1, created_at: '2026-11-30T10:05:00Z', target_or_source: '/api/v1/webhooks/inbound' },
    { id: 6, direction: 'inbound', event: 'service.cancelled', status: 'delivered', attempts: 2, created_at: '2026-11-30T09:45:00Z', target_or_source: '/api/v1/webhooks/inbound' },
    { id: 7, direction: 'inbound', event: 'client.updated', status: 'failed', attempts: 3, created_at: '2026-11-30T09:00:00Z', target_or_source: '/api/v1/webhooks/inbound' },
    { id: 8, direction: 'inbound', event: 'service.suspended', status: 'delivered', attempts: 1, created_at: '2026-11-30T08:30:00Z', target_or_source: '/api/v1/webhooks/inbound' },
  ]
  nextWebhookDeliveryId = 9
  mockSocialLoginSettings = {
    telegram_enabled: false, telegram_bot_username: '', telegram_bot_token_configured: false,
    google_enabled: false, google_client_id: '', google_client_secret_configured: false,
  }
  mockCaptchaSettings = {
    enabled: true, provider: 'custom', recaptcha_site_key: '',
    recaptcha_secret_configured: false, custom_models: ['math', 'text', 'reverse'],
  }
  mockCaptchaChallenge = null
  mockWidgetSettings = { rows_visible: 5 }
  try { window.localStorage.removeItem('autods.widget.rows') } catch { /* non-browser */ }
  mockLanguages = seedMockLanguages()
  mockConnectedAccounts = seedMockConnectedAccounts()
}

/** Reset round mock state (tests only). */
export function resetMockRound(): void {
  mockDefaultTrafficBasis = 'service_group'
  mockGroups = [
    { id: 1, name: 'Group-A', name_fa: 'گروه الف', name_en: 'Group-A', description: 'High-traffic services', description_fa: 'سرویس‌های پرمصرف', description_en: 'High-traffic services', default_policy_id: 3, member_ids: [1, 3], action_type: 'suspend', traffic_basis: 'upload' },
    { id: 2, name: 'Group-B', name_fa: 'گروه ب', name_en: 'Group-B', description: 'Standard services', description_fa: 'سرویس‌های استاندارد', description_en: 'Standard services', default_policy_id: null, member_ids: [2], action_type: 'throttle', traffic_basis: 'download' },
  ]
  nextGroupId = 3
  mockRouters = [
    { id: 1, name: 'rtr-edge-01', mgmt_ip: '10.200.0.11', mgmt_port: 22, device_type: 'cisco_ios', is_active: true, connection_type: 'SSH', router_profile: { model: 'ISR 4331', netflow_version: 'v9', export_destination: '10.200.0.20:2055', sampling_rate: 1, ssh_username_ref: 'netops', ssh_key_ref: 'autods-router-key', notes: 'Edge router' } },
    { id: 2, name: 'rtr-core-01', mgmt_ip: '10.200.0.15', mgmt_port: 22, device_type: 'cisco_ios', is_active: true, connection_type: 'SSH', router_profile: { model: 'ASR 1001-X', netflow_version: 'ipfix', export_destination: '10.200.0.20:2055', sampling_rate: 10, ssh_username_ref: 'netops', ssh_key_ref: 'autods-router-key', notes: 'Core router' } },
  ]
  nextRouterId = 3
  // Dedup-ux round state: devices, templates, sources, assignments.
  devices = [
    { id: 1, hostname: 'srv-01', role: 'router', address: '10.200.0.11', status: 'active', mgmt_port: 22, nfsen_source_id: '11111111-1111-4111-8111-111111111111', ssh_username: 'netops', credential_set: true },
    { id: 2, hostname: 'sw-01', role: 'switch', address: '10.200.0.12', status: 'active', mgmt_port: 22, nfsen_source_id: '22222222-2222-4222-8222-222222222222', ssh_username: 'netops', credential_set: true },
    { id: 3, hostname: 'ilo-01', role: 'ilo', address: '10.200.0.13', status: 'suspended', mgmt_port: 22, nfsen_source_id: null, ssh_username: null, credential_set: false },
    { id: 4, hostname: 'fw-01', role: 'firewall', address: '10.200.0.14', status: 'active', mgmt_port: 22, nfsen_source_id: '33333333-3333-4333-8333-333333333333', ssh_username: null, credential_set: false },
    { id: 5, hostname: 'srv-02', role: 'router', address: '10.200.0.15', status: 'active', mgmt_port: 22, nfsen_source_id: '11111111-1111-4111-8111-111111111111', ssh_username: null, credential_set: false },
    { id: 6, hostname: 'mon-01', role: 'monitor', address: '10.200.0.16', status: 'active', mgmt_port: 22, nfsen_source_id: null, ssh_username: null, credential_set: false },
  ]
  nextDeviceId = 7
  templates = [
    { id: 1, name: 'AUTODS-THROTTLE', purpose: 'quota throttle', purpose_fa: 'محدودیت سهمیه', purpose_en: 'quota throttle', version: 1, status: 'approved', device_type: 'cisco_ios', variables: 'service_id, quota_bytes', model: 'cisco_ios', action: 'throttle', enabled: true, content: 'tc class change dev {iface} parent 1: classid 1:10 htb rate 10mbit ceil 10mbit # service {service_id}' },
    { id: 2, name: 'AUTODS-SUSPEND', purpose: 'quota suspend', purpose_fa: 'تعلیق سهمیه', purpose_en: 'quota suspend', version: 2, status: 'approved', device_type: 'cisco_ios', variables: 'service_id', model: 'cisco_ios', action: 'suspend', enabled: true, content: 'tc qdisc add dev {iface} root netem loss 100% # service {service_id}' },
    { id: 3, name: 'AUTODS-RESUME', purpose: 'quota resume', purpose_fa: 'از سرگیری سهمیه', purpose_en: 'quota resume', version: 1, status: 'approved', device_type: 'cisco_ios', variables: 'service_id', model: 'cisco_ios', action: 'resume', enabled: true, content: 'tc qdisc del dev {iface} root # service {service_id}' },
    { id: 4, name: 'AUTODS-NOTIFY', purpose: 'quota notice', purpose_fa: 'اطلاع‌رسانی سهمیه', purpose_en: 'quota notice', version: 3, status: 'draft', device_type: 'cisco_ios', variables: 'service_id, quota_percent', model: 'cisco_ios', action: 'notify', enabled: false, content: 'echo "quota {quota_percent}% reached" # service {service_id}' },
  ]
  nextTemplateId = 5
  policies = [
    { id: 1, name: 'Quota-80', name_fa: 'سهمیه ۸۰٪', name_en: 'Quota-80', action: 'throttle', quota_percent_trigger: 80, is_active: true, template_version_id: null as number | null, release_template_version_id: null as number | null },
    { id: 2, name: 'Quota-95', name_fa: 'سهمیه ۹۵٪', name_en: 'Quota-95', action: 'throttle', quota_percent_trigger: 95, is_active: true, template_version_id: null as number | null, release_template_version_id: null as number | null },
    { id: 3, name: 'Quota-100', name_fa: 'سهمیه ۱۰۰٪', name_en: 'Quota-100', action: 'suspend', quota_percent_trigger: 100, is_active: true, template_version_id: null as number | null, release_template_version_id: null as number | null },
    { id: 4, name: 'Night-Window', name_fa: 'پنجرهٔ شبانه', name_en: 'Night-Window', action: 'notify', quota_percent_trigger: 50, is_active: false, template_version_id: null as number | null, release_template_version_id: null as number | null },
  ]
  nextPolicyId = 5
  nfsenSources = [
    { id: 1, uuid: '11111111-1111-4111-8111-111111111111', name: 'lab-src-01', flow_version: 'v9', is_active: true, collector: '127.0.0.1:2055', bytes_total: NFSEN_TRAFFIC_BYTES[0], connection_type: 'NetFlow', last_pull_at: '2026-12-01T07:55:00Z', last_pull_derived: true },
    { id: 2, uuid: '22222222-2222-4222-8222-222222222222', name: 'lab-src-02', flow_version: 'v9', is_active: true, collector: '127.0.0.1:2056', bytes_total: NFSEN_TRAFFIC_BYTES[1], connection_type: 'NetFlow', last_pull_at: '2026-12-01T07:50:00Z', last_pull_derived: true },
    { id: 3, uuid: '33333333-3333-4333-8333-333333333333', name: 'edge-src-01', flow_version: 'v5', is_active: true, collector: '10.200.0.20:2055', bytes_total: NFSEN_TRAFFIC_BYTES[2], connection_type: 'NetFlow', last_pull_at: null, last_pull_derived: false },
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
  mockSiteSettings = { panel_domain: 'https://rzatkv.github.io/AutoDS/', panel_name_fa: '', panel_name_en: '' }
  mockMyPreferences = {
    admin_id: 1,
    theme_mode: 'auto',
    theme_preset: 'default',
    theme_custom: { accent: '#6D5DF6', accent2: '#5A48E8', bg: '#FFFFFF', surface: '#FFFFFF' },
    calendar_system: 'jalali',
    animation_scope: 'global' as 'global' | 'per_admin',
    animation_parts: {
      sway: true, clouds: true, particles: true, precipitation: true,
      aurora: true, celestial: true, accents: true, accentCycle: true, loginOrbs: true, loginHero: true,
    },
    weather_city: 'Tehran',
    weather_country: 'Iran',
    weather_latitude: 35.6892,
    weather_longitude: 51.389,
  }
  mockWeatherDefault = { city: 'Tehran', country: 'Iran', latitude: 35.6892, longitude: 51.389 }
  mockGlobalAnimationParts = {
    sway: true, clouds: true, particles: true, precipitation: true,
    aurora: true, celestial: true, accents: true, accentCycle: true, loginOrbs: true, loginHero: true,
  }
  mockWeatherProvider = { provider: 'open-meteo', has_key: false, key_hint: null, key: '' }
  // Remove identifier-only + manual services created during the session.
  for (let i = services.length - 1; i >= 0; i--) {
    if (services[i].package === 'unassigned' || services[i].origin === 'manual') services.splice(i, 1)
  }
  nextServiceSeq = 7
  admins = seedMockAdmins()
  nextAdminId = 6
  mockCurrentMe = { id: 1, roles: ['super_admin'], permissions: [] }
  resetMockSessions()
  resetMockWidgetsRound()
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

// ---------- active sessions (round 18) ----------
// Demo seeds for GET /auth/sessions (own list) and
// GET /auth/sessions/admin (all users). The own list has four devices
// incl. one marked current; one own session carries location: null on
// purpose — the UI must show its IP only, never a fake location.
// Timestamps are fixed (not Date.now()) so tests assert exact values.
export type MockAuthSession = {
  id: string
  device: string
  platform: string
  browser: string
  ip: string
  location: string | null
  login_at: string
  last_active_at: string
  is_current: boolean
}

export type MockAdminSession = MockAuthSession & {
  user: { id: number; username: string }
}

function seedMockOwnSessions(): MockAuthSession[] {
  return [
    {
      id: 'sess-current', device: 'Windows • Chrome', platform: 'Windows', browser: 'Chrome',
      ip: '185.120.12.34', location: 'تهران، ایران',
      login_at: '2026-12-05T08:12:00Z', last_active_at: '2026-12-06T09:10:00Z', is_current: true,
    },
    {
      id: 'sess-android', device: 'Android • Chrome', platform: 'Android', browser: 'Chrome',
      ip: '5.160.44.21', location: 'تهران، ایران',
      login_at: '2026-12-04T19:40:00Z', last_active_at: '2026-12-06T08:02:00Z', is_current: false,
    },
    {
      id: 'sess-mac', device: 'macOS • Safari', platform: 'macOS', browser: 'Safari',
      ip: '91.98.77.10', location: null,
      login_at: '2026-12-03T11:25:00Z', last_active_at: '2026-12-05T22:15:00Z', is_current: false,
    },
    {
      id: 'sess-linux', device: 'Linux • Firefox', platform: 'Linux', browser: 'Firefox',
      ip: '178.22.90.5', location: 'اصفهان، ایران',
      login_at: '2026-12-01T09:00:00Z', last_active_at: '2026-12-04T17:30:00Z', is_current: false,
    },
  ]
}

function seedMockAdminSessions(): MockAdminSession[] {
  return [
    {
      id: 'sess-admin-1', device: 'Windows • Chrome', platform: 'Windows', browser: 'Chrome',
      ip: '185.120.12.34', location: 'تهران، ایران',
      login_at: '2026-12-05T08:12:00Z', last_active_at: '2026-12-06T09:10:00Z', is_current: true,
      user: { id: 1, username: 'admin' },
    },
    {
      id: 'sess-ops-1', device: 'Android • Chrome', platform: 'Android', browser: 'Chrome',
      ip: '5.160.44.21', location: 'تهران، ایران',
      login_at: '2026-12-05T07:30:00Z', last_active_at: '2026-12-06T08:45:00Z', is_current: false,
      user: { id: 2, username: 'ops' },
    },
    {
      id: 'sess-ops-2', device: 'Windows • Edge', platform: 'Windows', browser: 'Edge',
      ip: '5.160.44.22', location: null,
      login_at: '2026-12-02T10:00:00Z', last_active_at: '2026-12-05T12:00:00Z', is_current: false,
      user: { id: 2, username: 'ops' },
    },
    {
      id: 'sess-viewer-1', device: 'macOS • Safari', platform: 'macOS', browser: 'Safari',
      ip: '91.98.77.10', location: 'شیراز، ایران',
      login_at: '2026-12-04T14:20:00Z', last_active_at: '2026-12-05T09:00:00Z', is_current: false,
      user: { id: 3, username: 'viewer' },
    },
    {
      id: 'sess-billing-1', device: 'Linux • Firefox', platform: 'Linux', browser: 'Firefox',
      ip: '178.22.90.5', location: 'اصفهان، ایران',
      login_at: '2026-12-03T08:00:00Z', last_active_at: '2026-12-06T07:15:00Z', is_current: false,
      user: { id: 4, username: 'billing' },
    },
    {
      id: 'sess-auditor-1', device: 'Windows • Firefox', platform: 'Windows', browser: 'Firefox',
      ip: '185.120.99.8', location: null,
      login_at: '2026-12-01T12:00:00Z', last_active_at: '2026-12-02T18:40:00Z', is_current: false,
      user: { id: 5, username: 'auditor' },
    },
  ]
}

let mockOwnSessions: MockAuthSession[] = seedMockOwnSessions()
let mockAdminSessions: MockAdminSession[] = seedMockAdminSessions()

/** Restore the seeded sessions (called from resetMockRound). */
export function resetMockSessions(): void {
  mockOwnSessions = seedMockOwnSessions()
  mockAdminSessions = seedMockAdminSessions()
}

/** The admin sessions endpoints mirror the backend's gate: only
 * admin / super_admin roles (or the sessions.manage permission) may
 * list or terminate other users' sessions. */
function mockCanAdminSessions(): boolean {
  return mockCurrentMe.roles.includes('super_admin')
    || mockCurrentMe.roles.includes('admin')
    || mockCurrentMe.permissions.includes('sessions.manage')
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


// ---------- widgets + menus + WHMCS round (2026-11-30) ----------
// Dashboard layout (per admin; the demo keeps it in module state and
// localStorage, the real backend via GET/PUT /dashboard/layout).
export const DEFAULT_DASHBOARD_ORDER = [
  'service-status', 'recent-customers', 'high-usage',
  'active-devices', 'last-packages', 'hourly-traffic',
] as const
export type DashboardWidgetId = (typeof DEFAULT_DASHBOARD_ORDER)[number]
export type DashboardLayout = {
  order: string[]
  // Sizes follow the backend contract: w is the grid-column span
  // (1 or 2), h is pixels. A pixel width stored by the old build is
  // NOT a span — the PUT handler below normalizes it to 1.
  // pw is the persisted pixel width the admin actually dragged to
  // (280..900): the resize handle shows live pixel feedback, and
  // before pw existed the commit kept only the span, so a span-1
  // widget dragged narrower snapped back to the column width at
  // pointerup and the admin read it as "resize doesn't stick" (live
  // defect 2026-12-02). pw is rendered as an inline width, capped by
  // max-width: 100% so it can never exceed its grid area on a narrow
  // viewport (a stored 800px width on a 412px phone renders at the
  // ~388px track, not off-screen).
  sizes: Record<string, { w?: number; h?: number; pw?: number }>
  collapsed: Record<string, boolean>
}
/** Persisted pixel-width range for a widget (resize drag clamp and
 * normalizer agree): the handle lets the admin drag between 280 and
 * 900px; anything outside is clamped, never rejected, so one bad
 * value can never fail the whole layout PUT. */
export const DASHBOARD_PW_MIN = 280
export const DASHBOARD_PW_MAX = 900
/** Normalize a dashboard layout to the backend contract (w: span 1|2,
 * h: pixels clamped 180..800, pw: persisted pixel width clamped
 * 280..900; order filtered to known ids, gaps filled; collapsed kept
 * only for boolean values). A legacy pixel width stored by the
 * pre-round-3 build (e.g. w: 472) becomes span 1 instead of wedging
 * the grid as `grid-column: span 472` — which blew widgets 7–9k px
 * wide and pushed their resize handles thousands of px off-screen
 * (user report 2026-12-02: widgets sticking out of the page, resize
 * control gone). Applied on EVERY read, not just PUT, so a stale
 * stored layout self-heals on the next load. `prevSizes` keeps a
 * previous height / pixel width when the new one is missing/invalid,
 * same as the PUT handler used to. */
export function normalizeDashboardLayout(
  raw: Partial<DashboardLayout>,
  prevSizes?: DashboardLayout['sizes'],
): DashboardLayout {
  const known = DEFAULT_DASHBOARD_ORDER as readonly string[]
  const order = (Array.isArray(raw.order) ? raw.order : [])
    .filter((id): id is string => typeof id === 'string')
    .filter((id) => known.includes(id))
  for (const id of DEFAULT_DASHBOARD_ORDER) {
    if (!order.includes(id)) order.push(id)
  }
  const sizes: DashboardLayout['sizes'] = {}
  const rawSizes = (raw.sizes ?? {}) as Record<string, { w?: unknown; h?: unknown; pw?: unknown }>
  for (const [widgetId, size] of Object.entries(rawSizes)) {
    if (!size || typeof size !== 'object') continue
    if (!known.includes(widgetId)) continue
    const prevH = prevSizes?.[widgetId]?.h
    const prevPw = prevSizes?.[widgetId]?.pw
    sizes[widgetId] = {
      w: size.w === 2 ? 2 : 1,
      h: typeof size.h === 'number' && Number.isFinite(size.h)
        ? Math.min(800, Math.max(180, Math.round(size.h)))
        : prevH,
      pw: typeof size.pw === 'number' && Number.isFinite(size.pw)
        ? Math.min(DASHBOARD_PW_MAX, Math.max(DASHBOARD_PW_MIN, Math.round(size.pw)))
        : prevPw,
    }
  }
  const collapsed: Record<string, boolean> = {}
  for (const [key, value] of Object.entries(raw.collapsed ?? {})) {
    if (typeof value === 'boolean') collapsed[key] = value
  }
  // The service-status widget is the primary status widget (first in
  // order) and must ALWAYS load expanded: a stale persisted
  // collapsed=true (e.g. left by an old session in a shared browser)
  // left it an empty white card reading «باز کردن ویجت» on fresh loads
  // while every other widget showed its content — the data was present,
  // only the default state was wrong. Dropping it here self-heals any
  // stored layout on the next read (readStoredLayout writes the
  // normalized form back, and the GET/PUT handlers normalize too).
  // In-session collapse still works: the layout override wins until
  // reload, so the collapse button is not broken — it just does not
  // persist across loads for this one widget.
  delete collapsed['service-status']
  return { order: order.length ? order : [...DEFAULT_DASHBOARD_ORDER], sizes, collapsed }
}
function readStoredLayout(): DashboardLayout | null {
  try {
    const raw = window.localStorage.getItem('autods.dashboard.layout')
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<DashboardLayout>
    if (!Array.isArray(parsed.order) || parsed.order.length === 0) return null
    const layout = normalizeDashboardLayout(parsed)
    // Self-heal: write the normalized form back so the stale value
    // (e.g. pixel widths) is gone for good, not just masked in memory.
    try { window.localStorage.setItem('autods.dashboard.layout', JSON.stringify(layout)) } catch { /* non-browser */ }
    return layout
  } catch { return null }
}
let mockDashboardLayout: DashboardLayout = readStoredLayout() ?? {
  order: [...DEFAULT_DASHBOARD_ORDER], sizes: {}, collapsed: {},
}
function persistLayout(layout: DashboardLayout): void {
  mockDashboardLayout = layout
  try { window.localStorage.setItem('autods.dashboard.layout', JSON.stringify(layout)) } catch { /* non-browser */ }
}

/** Service-status group of one service (dashboard widget): active /
 * activating / exhausted (used >= quota) / not-renewed (suspended,
 * expired, deleted or seized — seized is NOT active). The backend's
 * status strings map the same way. */
export type ServiceStatusGroup = 'active' | 'activating' | 'exhausted' | 'not-renewed'
export function serviceStatusGroup(service: ServiceItem): ServiceStatusGroup {
  if (service.status === 'pending' || service.status === 'activating') return 'activating'
  if (service.status === 'exhausted' || service.status === 'limited'
    || (service.monthly_quota_bytes > 0 && (service.used_bytes ?? 0) >= service.monthly_quota_bytes)) return 'exhausted'
  if (service.status === 'suspended' || service.status === 'expired' || service.status === 'deleted' || service.status === 'seized') return 'not-renewed'
  return 'active'
}

/** Hourly traffic for today, 00:00 through the current hour. */
export function hourlyTrafficForToday(): Array<{ hour: string; bytes_total: number }> {
  const now = new Date()
  const rows: Array<{ hour: string; bytes_total: number }> = []
  for (let h = 0; h <= now.getHours(); h++) {
    const factor = 0.5 + 0.5 * Math.sin((h / 24) * Math.PI * 2 + 1.2) + (h % 3) * 0.12
    rows.push({ hour: String(h).padStart(2, '0'), bytes_total: Math.round(90 * 1024 ** 3 * Math.max(0.15, factor)) })
  }
  return rows
}

// Customer groups (widgets round): popup CRUD + assigned actions.
export type MockCustomerGroup = { id: number; name: string; name_fa?: string; name_en?: string; description: string; description_fa?: string; description_en?: string; action_type: string; member_ids: number[]; traffic_basis: 'download' | 'upload' | 'both' }
let mockCustomerGroups: MockCustomerGroup[] = [
  { id: 1, name: 'VIP', name_fa: 'ویژه', name_en: 'VIP', description: 'High-value customers', description_fa: 'مشتریان باارزش', description_en: 'High-value customers', action_type: 'notify', member_ids: [1, 3], traffic_basis: 'download' },
  { id: 2, name: 'Standard', name_fa: 'استاندارد', name_en: 'Standard', description: 'Standard customers', description_fa: 'مشتریان استاندارد', description_en: 'Standard customers', action_type: 'throttle', member_ids: [2, 4, 5, 6], traffic_basis: 'both' },
]
let nextCustomerGroupId = 3
// Per-customer / per-service assigned actions (widgets round).
const mockCustomerActions: Record<number, string[]> = { 1: ['notify'], 3: ['throttle'] }
const mockServiceActions: Record<number, string[]> = { 3: ['suspend'] }

// Purchased traffic (widgets round).
let mockPurchasedTraffic = [
  { id: 1, package: 'DS-PRO-256', package_id: 1, customer: 'Demo Customer 01', customer_fa: 'مشتری نمایشی ۰۱', customer_en: 'Demo Customer 01', customer_id: 1, service_public_id: 'ADS-SRV-2026-000001', purchased_at: '2026-11-20T10:00:00Z', status: 'active' },
  { id: 2, package: 'DS-PRO-128', package_id: 2, customer: 'Demo Customer 03', customer_fa: 'مشتری نمایشی ۰۳', customer_en: 'Demo Customer 03', customer_id: 3, service_public_id: 'ADS-SRV-2026-000003', purchased_at: '2026-11-24T09:30:00Z', status: 'active' },
  { id: 3, package: 'DS-STD-80', package_id: 3, customer: 'Demo Customer 04', customer_fa: 'مشتری نمایشی ۰۴', customer_en: 'Demo Customer 04', customer_id: 4, service_public_id: 'ADS-SRV-2026-000004', purchased_at: '2026-11-26T14:00:00Z', status: 'expired' },
  { id: 4, package: 'DS-PRO-320', package_id: 4, customer: 'Demo Customer 06', customer_fa: 'مشتری نمایشی ۰۶', customer_en: 'Demo Customer 06', customer_id: 6, service_public_id: 'ADS-SRV-2026-000006', purchased_at: '2026-11-29T11:00:00Z', status: 'active' },
]

// Per-device action shells (widgets round): one shell per action per device.
export type MockDeviceShell = { id: number; device_id: number; action: string; name: string; content: string; enabled: boolean }
let mockDeviceShells: MockDeviceShell[] = [
  { id: 1, device_id: 1, action: 'throttle', name: 'AUTODS-THROTTLE', content: 'tc class change dev {iface} parent 1: classid 1:10 htb rate 10mbit ceil 10mbit # service {service_id}', enabled: true },
  { id: 2, device_id: 1, action: 'suspend', name: 'AUTODS-SUSPEND', content: 'tc qdisc add dev {iface} root netem loss 100% # service {service_id}', enabled: true },
  { id: 3, device_id: 2, action: 'throttle', name: 'AUTODS-THROTTLE', content: 'tc class change dev {iface} parent 1: classid 1:10 htb rate 10mbit ceil 10mbit # service {service_id}', enabled: true },
  { id: 4, device_id: 5, action: 'resume', name: 'AUTODS-RESUME', content: 'tc qdisc del dev {iface} root # service {service_id}', enabled: true },
]
let nextDeviceShellId = 5

// NfSen consumed traffic (widgets round).
const mockConsumed = [
  { id: 1, interface: 'Port-channel1', ip: '10.200.1.10', bytes_total: 107374182400, service_public_id: 'ADS-SRV-2026-000001', created_at: '2026-11-30T08:00:00Z' },
  { id: 2, interface: 'GigabitEthernet0/1', ip: '10.200.2.20', bytes_total: 53687091200, service_public_id: 'ADS-SRV-2026-000002', created_at: '2026-11-30T08:15:00Z' },
  { id: 3, interface: 'Vlan100', ip: '10.200.3.30', bytes_total: 75161927680, service_public_id: 'ADS-SRV-2026-000003', created_at: '2026-11-30T09:00:00Z' },
  { id: 4, interface: 'GigabitEthernet0/2', ip: '10.200.4.40', bytes_total: 32212254720, service_public_id: 'ADS-SRV-2026-000004', created_at: '2026-11-30T09:30:00Z' },
  { id: 5, interface: 'Vlan200', ip: '10.200.5.50', bytes_total: 21474836480, service_public_id: 'ADS-SRV-2026-000005', created_at: '2026-11-30T10:00:00Z' },
  { id: 6, interface: 'Port-channel2', ip: '10.200.6.60', bytes_total: 96636764160, service_public_id: 'ADS-SRV-2026-000006', created_at: '2026-11-30T10:30:00Z' },
]
function ipToNumber(ip: string): number {
  const parts = ip.split('.').map(Number)
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) return NaN
  return ((parts[0] * 256 + parts[1]) * 256 + parts[2]) * 256 + parts[3]
}

// WHMCS module (widgets round): packages, settings, categorized logs.
let mockWhmcsPackages: Array<{ id: number; name: string; traffic_gb: number }> = [
  { id: 1, name: 'DS-PRO-256', traffic_gb: 256 },
  { id: 2, name: 'DS-PRO-128', traffic_gb: 128 },
  { id: 3, name: 'DS-STD-80', traffic_gb: 80 },
  { id: 4, name: 'DS-PRO-320', traffic_gb: 320 },
]
let nextWhmcsPackageId = 5
let mockWhmcsSettings = {
  // Money lives ONLY in the WHMCS module: this row keeps only the
  // three customer-visibility flags, all default ON.
  show_usage_graph: true, show_usage_log: true, show_purchase_log: true,
}

// Sync interval (brief §9 item 16, user 2026-11-30 16:06): minutes
// between the WHMCS usage-webhook sync and the NfSen usage pull.
// Default 5, clamped 1..60; persisted to localStorage in the demo.
// The contract is GET/PUT /settings/sync-interval {interval_minutes};
// no last-sync field is exposed by the backend contract, so the mock
// carries none either (the UI shows one only if the field appears).
function readStoredSyncInterval(): number {
  try {
    // Number(null) is 0, NOT NaN — a missing key must fall back to the
    // default 5, not clamp to the minimum 1 (probe-caught bug).
    const raw = window.localStorage.getItem('autods.sync.interval')
    const n = raw === null ? NaN : Number(raw)
    return Number.isFinite(n) ? Math.min(60, Math.max(1, Math.floor(n))) : 5
  } catch { return 5 }
}
let mockSyncInterval = readStoredSyncInterval()
const mockWhmcsLogs = [
  { id: 1, category: 'purchases', message: 'Customer 01 bought DS-PRO-256', message_fa: 'مشتری ۰۱ بستهٔ DS-PRO-256 را خرید', message_en: 'Customer 01 bought DS-PRO-256', created_at: '2026-11-20T10:00:00Z' },
  { id: 2, category: 'usage', message: 'ADS-SRV-2026-000003 reached 50% of quota', message_fa: 'ADS-SRV-2026-000003 به ۵۰٪ سهمیه رسید', message_en: 'ADS-SRV-2026-000003 reached 50% of quota', created_at: '2026-11-21T09:00:00Z' },
  { id: 3, category: 'shape', message: 'Shape 100 Mbps applied to ADS-SRV-2026-000001 on rtr-edge-01', message_fa: 'شکل‌دهی ۱۰۰ Mbps روی ADS-SRV-2026-000001 در rtr-edge-01 اعمال شد', message_en: 'Shape 100 Mbps applied to ADS-SRV-2026-000001 on rtr-edge-01', created_at: '2026-11-20T10:05:00Z' },
  { id: 4, category: 'wallet', message: 'Customer 04 wallet charged', message_fa: 'کیف پول مشتری ۰۴ شارژ شد', message_en: 'Customer 04 wallet charged', created_at: '2026-11-26T14:00:00Z' },
  { id: 5, category: 'actions', message: 'Suspend action executed for ADS-SRV-2026-000002', message_fa: 'اقدام تعلیق برای ADS-SRV-2026-000002 اجرا شد', message_en: 'Suspend action executed for ADS-SRV-2026-000002', created_at: '2026-11-25T10:02:00Z' },
  { id: 6, category: 'errors', message: 'IPPanel SMS send failed once (retried, sent)', message_fa: 'ارسال پیامک IPPanel یک بار ناموفق بود (دوباره تلاش شد، ارسال شد)', message_en: 'IPPanel SMS send failed once (retried, sent)', created_at: '2026-11-24T09:06:00Z' },
  { id: 7, category: 'webhook', message: 'WHMCS usage webhook delivered: 6 services, 307.2 GiB', message_fa: 'وب‌هوک مصرف WHMCS تحویل شد: ۶ سرویس، ۳۰۷٫۲ GiB', message_en: 'WHMCS usage webhook delivered: 6 services, 307.2 GiB', created_at: '2026-11-30T10:00:00Z' },
  { id: 8, category: 'webhook', message: 'NfSen usage pull finished: 3 sources', message_fa: 'دریافت مصرف NfSen به پایان رسید: ۳ منبع', message_en: 'NfSen usage pull finished: 3 sources', created_at: '2026-11-30T10:05:00Z' },
]

// Web-service API keys for WHMCS (widgets round): secret shown once.
export type MockApiKey = { id: number; name: string; name_fa?: string; name_en?: string; scopes: string[]; expires_at: string | null; last_used: string | null; created_at: string; prefix: string }
let mockApiKeys: MockApiKey[] = [
  { id: 1, name: 'WHMCS production', name_fa: 'WHMCS محیط واقعی', name_en: 'WHMCS production', scopes: ['services.read', 'services.write', 'usage.read'], expires_at: '2027-05-30T00:00:00Z', last_used: '2026-11-29T10:00:00Z', created_at: '2026-11-29T09:00:00Z', prefix: 'autods_live_9f2c' },
]
let nextApiKeyId = 2

/** Reset the widgets-round mock state (tests only). */
export function resetMockWidgetsRound(): void {
  mockDashboardLayout = { order: [...DEFAULT_DASHBOARD_ORDER], sizes: {}, collapsed: {} }
  try { window.localStorage.removeItem('autods.dashboard.layout') } catch { /* non-browser */ }
  mockCustomerGroups = [
    { id: 1, name: 'VIP', name_fa: 'ویژه', name_en: 'VIP', description: 'High-value customers', description_fa: 'مشتریان باارزش', description_en: 'High-value customers', action_type: 'notify', member_ids: [1, 3], traffic_basis: 'download' },
    { id: 2, name: 'Standard', name_fa: 'استاندارد', name_en: 'Standard', description: 'Standard customers', description_fa: 'مشتریان استاندارد', description_en: 'Standard customers', action_type: 'throttle', member_ids: [2, 4, 5, 6], traffic_basis: 'both' },
  ]
  nextCustomerGroupId = 3
  mockPurchasedTraffic = [
    { id: 1, package: 'DS-PRO-256', package_id: 1, customer: 'Demo Customer 01', customer_fa: 'مشتری نمایشی ۰۱', customer_en: 'Demo Customer 01', customer_id: 1, service_public_id: 'ADS-SRV-2026-000001', purchased_at: '2026-11-20T10:00:00Z', status: 'active' },
    { id: 2, package: 'DS-PRO-128', package_id: 2, customer: 'Demo Customer 03', customer_fa: 'مشتری نمایشی ۰۳', customer_en: 'Demo Customer 03', customer_id: 3, service_public_id: 'ADS-SRV-2026-000003', purchased_at: '2026-11-24T09:30:00Z', status: 'active' },
    { id: 3, package: 'DS-STD-80', package_id: 3, customer: 'Demo Customer 04', customer_fa: 'مشتری نمایشی ۰۴', customer_en: 'Demo Customer 04', customer_id: 4, service_public_id: 'ADS-SRV-2026-000004', purchased_at: '2026-11-26T14:00:00Z', status: 'expired' },
    { id: 4, package: 'DS-PRO-320', package_id: 4, customer: 'Demo Customer 06', customer_fa: 'مشتری نمایشی ۰۶', customer_en: 'Demo Customer 06', customer_id: 6, service_public_id: 'ADS-SRV-2026-000006', purchased_at: '2026-11-29T11:00:00Z', status: 'active' },
  ]
  mockDeviceShells = [
    { id: 1, device_id: 1, action: 'throttle', name: 'AUTODS-THROTTLE', content: 'tc class change dev {iface} parent 1: classid 1:10 htb rate 10mbit ceil 10mbit # service {service_id}', enabled: true },
    { id: 2, device_id: 1, action: 'suspend', name: 'AUTODS-SUSPEND', content: 'tc qdisc add dev {iface} root netem loss 100% # service {service_id}', enabled: true },
    { id: 3, device_id: 2, action: 'throttle', name: 'AUTODS-THROTTLE', content: 'tc class change dev {iface} parent 1: classid 1:10 htb rate 10mbit ceil 10mbit # service {service_id}', enabled: true },
    { id: 4, device_id: 5, action: 'resume', name: 'AUTODS-RESUME', content: 'tc qdisc del dev {iface} root # service {service_id}', enabled: true },
  ]
  nextDeviceShellId = 5
  mockWhmcsPackages = [
    { id: 1, name: 'DS-PRO-256', traffic_gb: 256 },
    { id: 2, name: 'DS-PRO-128', traffic_gb: 128 },
    { id: 3, name: 'DS-STD-80', traffic_gb: 80 },
    { id: 4, name: 'DS-PRO-320', traffic_gb: 320 },
  ]
  nextWhmcsPackageId = 5
  mockWhmcsSettings = {
    show_usage_graph: true, show_usage_log: true, show_purchase_log: true,
  }
  mockSyncInterval = 5
  try { window.localStorage.removeItem('autods.sync.interval') } catch { /* non-browser */ }
  mockApiKeys = [
    { id: 1, name: 'WHMCS production', name_fa: 'WHMCS محیط واقعی', name_en: 'WHMCS production', scopes: ['services.read', 'services.write', 'usage.read'], expires_at: '2027-05-30T00:00:00Z', last_used: '2026-11-29T10:00:00Z', created_at: '2026-11-29T09:00:00Z', prefix: 'autods_live_9f2c' },
  ]
  nextApiKeyId = 2
  for (const key of Object.keys(mockCustomerActions)) delete mockCustomerActions[Number(key)]
  mockCustomerActions[1] = ['notify']
  mockCustomerActions[3] = ['throttle']
  for (const key of Object.keys(mockServiceActions)) delete mockServiceActions[Number(key)]
  mockServiceActions[3] = ['suspend']
}

// ---------- demo-data language (language-purity round 3, 2026-12-02) ----------
// Seed/demo rows carry bilingual display strings as `field_fa` /
// `field_en` pairs — the same pattern as MockRole name_fa/name_en.
// mockGet localizes every response at the boundary: for any object
// with an `X_fa` + `X_en` string pair, `X` is set to the current UI
// language's variant. User-created rows have no pairs, so they render
// exactly as typed, in both languages. IDs, codes, emails, units and
// ISO dates never get pairs and are never touched.
// The current language lives in a module variable, synced
// synchronously by the app context whenever the user switches language
// (context.tsx initialLang/setLang); direct mockGet callers (tests)
// fall back to localStorage 'autods.lang', default fa.
let mockDemoLang: 'fa' | 'en' | null = null
export function setMockDemoLang(lang: string): void {
  mockDemoLang = lang === 'fa' ? 'fa' : 'en'
}
function currentMockLang(): 'fa' | 'en' {
  if (mockDemoLang) return mockDemoLang
  try {
    const stored = window.localStorage.getItem('autods.lang')
    return stored === 'en' ? 'en' : 'fa'
  } catch { return 'fa' }
}
/** Deep-copy a mock response, resolving every `X_fa`/`X_en` pair to the
 * current language's `X`. Seeds are never mutated, so switching
 * language (or localizing twice) always re-derives from the pairs. */
export function localizeDemoData<T>(value: T, lang: 'fa' | 'en'): T {
  if (Array.isArray(value)) return value.map((item) => localizeDemoData(item, lang)) as T
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      out[key] = localizeDemoData(entry, lang)
    }
    for (const key of Object.keys(out)) {
      if (!key.endsWith('_fa')) continue
      const base = key.slice(0, -3)
      const fa = out[key]
      const en = out[`${base}_en`]
      if (typeof fa === 'string' && typeof en === 'string') {
        out[base] = lang === 'fa' ? fa : en
      }
    }
    return out as T
  }
  return value
}

function mockGetRaw(path: string, body?: unknown): unknown {
  const [clean, queryString] = path.split('?')
  const query = new URLSearchParams(queryString || '')
  // ---------- widgets + menus + WHMCS round (2026-11-30) ----------
  // Dashboard layout: GET returns the stored layout (normalized, so a
  // stale pixel-width layout can never wedge the grid); PUT replaces it.
  if (clean === '/dashboard/layout') {
    if (body) {
      const b = body as Partial<DashboardLayout>
      // Normalize sizes to the backend contract via the shared helper:
      // a legacy pixel width stored by the broken build (e.g. w: 472)
      // becomes span 1 instead of wedging the grid, and a
      // missing/invalid height keeps the previous one.
      const layout = normalizeDashboardLayout(
        {
          ...b,
          sizes: (b.sizes ?? mockDashboardLayout.sizes) as DashboardLayout['sizes'],
          collapsed: (b.collapsed ?? mockDashboardLayout.collapsed) as Record<string, boolean>,
        },
        mockDashboardLayout.sizes,
      )
      persistLayout(layout)
      return { ...layout }
    }
    return { ...normalizeDashboardLayout(mockDashboardLayout) }
  }
  if (clean === '/dashboard/stats') {
    const active = services.filter((s) => s.status === 'active')
    const inactive = services.filter((s) => s.status !== 'active')
    const activeCustomers = new Set(active.map((s) => s.customer).filter(Boolean))
    const expiredCustomers = new Set(
      services.filter((s) => s.status === 'suspended' || s.status === 'expired' || s.status === 'deleted')
        .map((s) => s.customer).filter(Boolean),
    )
    return {
      active_services: active.length,
      inactive_services: inactive.length,
      active_customers_with_active_service: activeCustomers.size,
      customers_with_expired_or_deleted_service: expiredCustomers.size,
    }
  }
  if (clean === '/dashboard/recent-customers') {
    const rows = [...customers]
      .sort((a, b) => String(b.created_at ?? '').localeCompare(String(a.created_at ?? '')))
      .slice(0, 5)
      .map((c) => ({
        id: c.id, full_name: c.full_name ?? c.display_name,
        full_name_fa: c.full_name_fa ?? c.full_name ?? c.display_name,
        full_name_en: c.full_name_en ?? c.full_name ?? c.display_name,
        email: c.email,
        mobile: c.mobile ?? '', whmcs_user_id: c.whmcs_user_id ?? c.whmcs_client_id,
        created_at: c.created_at ?? '',
      }))
    return { customers: rows }
  }
  if (clean === '/dashboard/high-usage-services') {
    const rows = [...services]
      .map((s) => {
        // The service owner is keyed by slug (demo-customer-0N); the
        // widget must show the localized customer NAME, like the
        // recent-customers widget does — so resolve the slug to the
        // customer record and carry its fa/en name pair (the mockGet
        // boundary then picks the UI language's variant for `customer`).
        const owner = customers.find((c) => s.customer === `demo-customer-0${c.id}`)
        return {
          public_id: s.public_id, customer: s.customer ?? '',
          customer_fa: owner?.full_name_fa ?? owner?.full_name ?? owner?.display_name ?? s.customer ?? '',
          customer_en: owner?.full_name_en ?? owner?.full_name ?? owner?.display_name ?? s.customer ?? '',
          used_bytes: s.used_bytes ?? 0, monthly_quota_bytes: s.monthly_quota_bytes,
          used_percent: usedPercentOf(s), status: s.status,
        }
      })
      .sort((a, b) => b.used_percent - a.used_percent)
      .slice(0, 6)
    return { services: rows }
  }
  if (clean === '/dashboard/active-devices') {
    return {
      devices: devices
        .filter((d) => d.status === 'active' && (d.role === 'router' || d.role === 'switch'))
        .map((d) => ({ id: d.id, name: d.hostname, type: d.role, ip: d.address, status: d.status })),
    }
  }
  if (clean === '/dashboard/last-activated-packages') {
    return {
      packages: [...mockPurchasedTraffic]
        .sort((a, b) => b.purchased_at.localeCompare(a.purchased_at))
        .slice(0, 5)
        .map((p) => ({
          id: p.id, name: p.package, customer: p.customer,
          // The seed rows already carry the fa/en name pair; pass it
          // through so the mockGet boundary localizes `customer` (the
          // old mapping dropped the pair and the widget showed the raw
          // English name in the fa UI).
          customer_fa: p.customer_fa ?? p.customer,
          customer_en: p.customer_en ?? p.customer,
          service_public_id: p.service_public_id,
          activated_at: p.purchased_at,
        })),
    }
  }
  if (clean === '/dashboard/hourly-traffic') {
    return { hours: hourlyTrafficForToday() }
  }
  // Customers CRUD + per-customer actions (before the generic /customers list).
  if (clean.match(/^\/customers\/\d+\/actions$/)) {
    const id = Number(clean.split('/')[2])
    const b = body as { action?: string; actions?: string[] } | undefined
    const actions = b?.actions ?? (b?.action ? [b.action] : [])
    mockCustomerActions[id] = actions
    return { status: 'ok', customer_id: id, actions }
  }
  if (clean.match(/^\/customers\/\d+$/) && (body as { _method?: string } | undefined)?._method === 'DELETE') {
    const id = Number(clean.split('/').pop())
    for (let i = customers.length - 1; i >= 0; i--) {
      if (customers[i].id === id) customers.splice(i, 1)
    }
    return { status: 'ok' }
  }
  if (clean.match(/^\/customers\/\d+$/) && body) {
    const id = Number(clean.split('/').pop())
    const c = customers.find((x) => x.id === id) as unknown as Record<string, unknown> | undefined
    if (c) {
      const b = body as Record<string, unknown>
      for (const key of ['full_name', 'display_name', 'email', 'mobile', 'birth_date', 'whmcs_user_id', 'whmcs_client_id', 'status', 'traffic_basis']) {
        if (b[key] !== undefined) c[key] = b[key]
      }
      if (b.full_name !== undefined) c.display_name = b.full_name
      if (b.full_name !== undefined || b.display_name !== undefined) {
        const name = String(c.display_name ?? c.full_name ?? '')
        c.display_name_fa = name; c.display_name_en = name; c.full_name_fa = name; c.full_name_en = name
      }
      return { status: 'ok', customer: customerRow(c as never) }
    }
    return {}
  }
  if (clean === '/customers' && body) {
    const b = body as { full_name?: string; display_name?: string; email?: string; mobile?: string; birth_date?: string | null; whmcs_user_id?: number; whmcs_client_id?: number; status?: string; traffic_basis?: string }
    const id = Math.max(0, ...customers.map((c) => c.id)) + 1
    const row = {
      id, whmcs_client_id: b.whmcs_client_id ?? b.whmcs_user_id ?? 810000 + id,
      display_name: b.full_name ?? b.display_name ?? '', display_name_fa: b.full_name ?? b.display_name ?? '', display_name_en: b.full_name ?? b.display_name ?? '',
      full_name: b.full_name ?? b.display_name ?? '', full_name_fa: b.full_name ?? b.display_name ?? '', full_name_en: b.full_name ?? b.display_name ?? '',
      email: b.email ?? '', mobile: b.mobile ?? '', birth_date: b.birth_date ?? '', whmcs_user_id: b.whmcs_user_id ?? b.whmcs_client_id ?? 810000 + id,
      created_at: new Date().toISOString(), status: b.status ?? 'active',
      traffic_basis: b.traffic_basis ?? 'both',
    }
    customers.push(row)
    return { status: 'created', customer: customerRow(row) }
  }
  // Customer groups CRUD.
  if (clean.match(/^\/customer-groups\/\d+$/) && (body as { _method?: string } | undefined)?._method === 'DELETE') {
    const id = Number(clean.split('/').pop())
    mockCustomerGroups = mockCustomerGroups.filter((g) => g.id !== id)
    return { status: 'ok' }
  }
  if (clean.match(/^\/customer-groups\/\d+$/) && body) {
    const id = Number(clean.split('/').pop())
    const g = mockCustomerGroups.find((x) => x.id === id)
    if (g) {
      const b = body as { name?: string; description?: string; action_type?: string; traffic_basis?: string; actions?: string[]; member_ids?: number[] }
      if (b.name !== undefined) { g.name = b.name; g.name_fa = b.name; g.name_en = b.name }
      if (b.description !== undefined) { g.description = b.description; g.description_fa = b.description; g.description_en = b.description }
      if (b.action_type !== undefined) g.action_type = b.action_type
      if (b.traffic_basis !== undefined) g.traffic_basis = b.traffic_basis as MockCustomerGroup['traffic_basis']
      if (Array.isArray(b.member_ids)) g.member_ids = b.member_ids
      return { status: 'ok', group: { ...g, member_count: g.member_ids.length } }
    }
    return {}
  }
  if (clean === '/customer-groups' && body) {
    const b = body as { name?: string; description?: string; action_type?: string; traffic_basis?: string; member_ids?: number[] }
    const group: MockCustomerGroup = {
      id: nextCustomerGroupId, name: b?.name || `Group-${nextCustomerGroupId}`,
      name_fa: b?.name || `Group-${nextCustomerGroupId}`, name_en: b?.name || `Group-${nextCustomerGroupId}`,
      description: b?.description || '', description_fa: b?.description || '', description_en: b?.description || '',
      action_type: b?.action_type || 'notify',
      traffic_basis: (b?.traffic_basis as MockCustomerGroup['traffic_basis']) || 'both',
      member_ids: b?.member_ids ?? [],
    }
    nextCustomerGroupId += 1
    mockCustomerGroups.push(group)
    return { status: 'created', group: { ...group, member_count: 0 } }
  }
  if (clean === '/customer-groups') {
    return { groups: mockCustomerGroups.map((g) => ({ ...g, member_count: g.member_ids.length })) }
  }
  if (clean === '/traffic/purchased') {
    return { purchases: mockPurchasedTraffic }
  }
  // Per-device action shells.
  if (clean.match(/^\/devices\/[^/]+\/action-shells\/\d+$/) && (body as { _method?: string } | undefined)?._method === 'DELETE') {
    const shellId = Number(clean.split('/').pop())
    mockDeviceShells = mockDeviceShells.filter((x) => x.id !== shellId)
    return { status: 'ok' }
  }
  if (clean.match(/^\/devices\/[^/]+\/action-shells\/\d+$/) && body) {
    const shellId = Number(clean.split('/').pop())
    const row = mockDeviceShells.find((x) => x.id === shellId)
    if (row) {
      const b = body as Partial<MockDeviceShell>
      if (b.name !== undefined) row.name = b.name
      if (b.action !== undefined) row.action = b.action
      if (b.content !== undefined) row.content = b.content
      if (b.enabled !== undefined) row.enabled = b.enabled
      return { status: 'ok', shell: row }
    }
    return {}
  }
  if (clean.match(/^\/devices\/[^/]+\/action-shells$/) && body) {
    const deviceId = Number(clean.split('/')[2])
    const b = body as { action?: string; name?: string; content?: string; enabled?: boolean }
    const row: MockDeviceShell = {
      id: nextDeviceShellId, device_id: deviceId, action: b?.action || 'notify',
      name: b?.name || `AUTODS-${(b?.action || 'notify').toUpperCase()}`,
      content: b?.content || '', enabled: b?.enabled ?? true,
    }
    nextDeviceShellId += 1
    mockDeviceShells.push(row)
    return { status: 'created', shell: row }
  }
  if (clean.match(/^\/devices\/[^/]+\/action-shells$/)) {
    const deviceId = Number(clean.split('/')[2])
    return { shells: mockDeviceShells.filter((x) => x.device_id === deviceId) }
  }
  // NfSen consumed traffic with filters.
  if (clean === '/nfsen/consumed') {
    const iface = (query.get('interface') || '').toLowerCase()
    const ip = query.get('ip') || ''
    const start = query.get('ip_start') || ''
    const end = query.get('ip_end') || ''
    const startN = start ? ipToNumber(start) : NaN
    const endN = end ? ipToNumber(end) : NaN
    return {
      rows: mockConsumed.filter((row) =>
        (!iface || row.interface.toLowerCase().includes(iface))
        && (!ip || row.ip === ip)
        && (!Number.isFinite(startN) || ipToNumber(row.ip) >= startN)
        && (!Number.isFinite(endN) || ipToNumber(row.ip) <= endN)),
    }
  }
  if (clean === '/actions/log') {
    return {
      logs: shellExecutions.map((e) => ({
        id: e.id, action: e.template, device: e.device, service: e.service,
        status: e.status, created_at: e.created_at,
      })),
    }
  }
  // WHMCS module: packages, settings, logs, info.
  if (clean.match(/^\/whmcs\/module\/packages\/\d+$/) && (body as { _method?: string } | undefined)?._method === 'DELETE') {
    const id = Number(clean.split('/').pop())
    mockWhmcsPackages = mockWhmcsPackages.filter((p) => p.id !== id)
    return { status: 'ok' }
  }
  if (clean.match(/^\/whmcs\/module\/packages\/\d+$/) && body) {
    const id = Number(clean.split('/').pop())
    const p = mockWhmcsPackages.find((x) => x.id === id)
    if (p) {
      const b = body as Partial<typeof mockWhmcsPackages[number]>
      if (b.name !== undefined) p.name = b.name
      if (b.traffic_gb !== undefined) p.traffic_gb = b.traffic_gb
      return { status: 'ok', package: p }
    }
    return {}
  }
  if (clean === '/whmcs/module/packages' && body) {
    const b = body as { name?: string; traffic_gb?: number }
    const p: { id: number; name: string; traffic_gb: number } = { id: nextWhmcsPackageId, name: b?.name || `PKG-${nextWhmcsPackageId}`, traffic_gb: b?.traffic_gb ?? 0 }
    nextWhmcsPackageId += 1
    mockWhmcsPackages.push(p)
    return { status: 'created', package: p }
  }
  if (clean === '/whmcs/module/packages') return { packages: mockWhmcsPackages }
  if (clean === '/settings/default-traffic-basis') {
    if (body) {
      const b = body as { default_traffic_basis?: string }
      const value = b?.default_traffic_basis
      if (value !== undefined) {
        if (!['service_group', 'customer', 'download', 'upload', 'both'].includes(value)) {
          throw new Error('unknown default_traffic_basis')
        }
        mockDefaultTrafficBasis = value as SystemDefaultBasis
      }
      return { default_traffic_basis: mockDefaultTrafficBasis, choices: ['service_group', 'customer', 'download', 'upload', 'both'] }
    }
    return { default_traffic_basis: mockDefaultTrafficBasis, choices: ['service_group', 'customer', 'download', 'upload', 'both'] }
  }
  if (clean === '/settings/sync-interval') {
    if (body) {
      const b = body as { interval_minutes?: number }
      const n = Math.floor(b?.interval_minutes ?? mockSyncInterval)
      mockSyncInterval = Number.isFinite(n) ? Math.min(60, Math.max(1, n)) : mockSyncInterval
      try { window.localStorage.setItem('autods.sync.interval', String(mockSyncInterval)) } catch { /* non-browser */ }
      return { interval_minutes: mockSyncInterval }
    }
    return { interval_minutes: mockSyncInterval }
  }
  if (clean === '/whmcs/module/settings') {
    if (body) {
      const b = body as Partial<typeof mockWhmcsSettings>
      if (b.show_usage_graph !== undefined) mockWhmcsSettings.show_usage_graph = b.show_usage_graph
      if (b.show_usage_log !== undefined) mockWhmcsSettings.show_usage_log = b.show_usage_log
      if (b.show_purchase_log !== undefined) mockWhmcsSettings.show_purchase_log = b.show_purchase_log
      return { ...mockWhmcsSettings }
    }
    return { ...mockWhmcsSettings }
  }
  if (clean === '/whmcs/module/logs') {
    const category = query.get('category') || ''
    return { logs: mockWhmcsLogs.filter((l) => !category || l.category === category) }
  }
  if (clean === '/whmcs/module/info') {
    return { version: '1.1.0', filename: 'autods-whmcs-module-1.1.0.zip', name: 'AutoDS Traffic WHMCS Module' }
  }
  // Web-service API keys.
  if (clean.match(/^\/settings\/api-keys\/\d+\/rotate$/)) {
    const id = Number(clean.split('/')[3])
    const key = mockApiKeys.find((k) => k.id === id)
    if (!key) throw new Error('api key not found')
    const secret = `autods_live_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`
    key.prefix = secret.slice(0, 16)
    return { status: 'ok', key, secret }
  }
  if (clean.match(/^\/settings\/api-keys\/\d+$/) && (body as { _method?: string } | undefined)?._method === 'DELETE') {
    const id = Number(clean.split('/').pop())
    mockApiKeys = mockApiKeys.filter((k) => k.id !== id)
    return { status: 'ok' }
  }
  if (clean === '/settings/api-keys' && body) {
    const b = body as { name?: string; scopes?: string[]; expires_at?: string | null; rotate_from?: number }
    const secret = `autods_live_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`
    const key: MockApiKey = {
      id: nextApiKeyId, name: b?.name || `Key ${nextApiKeyId}`,
      name_fa: b?.name || `Key ${nextApiKeyId}`, name_en: b?.name || `Key ${nextApiKeyId}`,
      scopes: b?.scopes ?? ['services.read'], expires_at: b?.expires_at ?? null,
      last_used: null, created_at: new Date().toISOString(), prefix: secret.slice(0, 16),
    }
    nextApiKeyId += 1
    mockApiKeys.push(key)
    // Rotation (backend contract: create with rotate_from revokes the
    // old key; the dedicated /rotate URL has no backend route).
    let rotatedFrom: number | undefined
    if (typeof b?.rotate_from === 'number') {
      rotatedFrom = b.rotate_from
      mockApiKeys = mockApiKeys.filter((k) => k.id !== rotatedFrom)
    }
    return { status: 'created', key, secret, ...(rotatedFrom !== undefined ? { rotated_from: rotatedFrom } : {}) }
  }
  if (clean === '/settings/api-keys') return { keys: mockApiKeys }
  // Per-service action assignment.
  if (clean.match(/^\/services\/\d+\/actions$/)) {
    const id = Number(clean.split('/')[2])
    const b = body as { action?: string; actions?: string[] } | undefined
    const actions = b?.actions ?? (b?.action ? [b.action] : [])
    mockServiceActions[id] = actions
    return { status: 'ok', service_id: id, actions }
  }
  // Specific write/dry-run actions first: the generic list branches below
  // would otherwise swallow them (e.g. '/nfsen-sources/create' contains
  // '/nfsen-sources').
  if (clean.includes('/nfsen-sources/create')) {
    const b = body as { name?: string; flow_version?: string; collector?: string; collector_host?: string; collector_port?: number; data_root?: string } | undefined
    const source = {
      id: nextSourceId, uuid: `00000000-0000-4000-8000-${String(nextSourceId).padStart(12, '0')}`,
      name: b?.name || `demo-src-${String(nextSourceId).padStart(2, '0')}`,
      flow_version: b?.flow_version || 'v9', is_active: true,
      collector: b?.collector || (b?.collector_host ? `${b.collector_host}:${b.collector_port ?? 2055}` : '127.0.0.1:2057'),
      bytes_total: 0, connection_type: 'NetFlow',
      last_pull_at: null, last_pull_derived: false,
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
  // Dry-run (2026-12-02): simulate the REQUESTED template/version,
  // not always template 1 — the toolbar button runs the shell the
  // user selected, the popup button runs the shell being edited.
  if (clean.match(/\/command-templates\/\d+\/versions\/\d+\/dry-run/)) {
    const parts = clean.split('/')
    const id = Number(parts[2])
    const version = Number(parts[4])
    const template = templates.find((t) => t.id === id)
    if (!template) {
      throw new Error('API 404: template not found')
    }
    return {
      rendered_text: '# Mock dry run — no real command is executed\n'
        + `${template.content}\n`
        + `# template ${template.name} v${version}, target ADS-SRV-2026-000001 (mock)`,
    }
  }
  // Command templates (dedup-ux round §9): one per model + action.
  // Toggle first tries POST .../toggle; the frontend falls back to
  // PUT {enabled} when the toggle endpoint does not exist — both are
  // handled here so the demo works either way.
  // Template approve (2026-12-02): self-approval is ALLOWED — the
  // backend D-26 "approver must differ from creator" rule is being
  // lifted, so the mock approves unconditionally and never rejects
  // with a different-admin error.
  if (clean.match(/\/command-templates\/\d+\/versions\/\d+\/approve/)) {
    const parts = clean.split('/')
    const id = Number(parts[2])
    const version = Number(parts[4])
    const template = templates.find((t) => t.id === id)
    if (template) {
      template.status = 'approved'
      template.enabled = true
      if (version) template.version = version
    }
    return template ? { status: 'approved', template } : {}
  }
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
    const b = body as { name?: string; model?: string; device_model?: string; action?: string; content?: string; body?: string; purpose?: string; device_type?: string; variables?: string | string[] } | undefined
    // Security analysis (2026-12-02): mirror the backend's
    // validate_body keyword rule — a forbidden keyword in the body is
    // a 400 naming the flagged keyword. (Only the keyword rule is
    // mirrored: the seeded demo shells do not satisfy the backend's
    // {{placeholder}} / end+write-memory footer rules.)
    const forbidden = findForbiddenKeywords(b?.content ?? b?.body ?? '')
    if (forbidden.length > 0) {
      throw new Error(`API 400: forbidden keyword in template body: ${forbidden[0]}`)
    }
    const template: CommandTemplate = {
      id: nextTemplateId, name: b?.name || `AUTODS-TEMPLATE-${nextTemplateId}`,
      purpose: b?.purpose || b?.action || 'custom',
      purpose_fa: b?.purpose || b?.action || 'custom', purpose_en: b?.purpose || b?.action || 'custom', version: 1,
      status: 'draft', device_type: b?.device_type || b?.device_model || b?.model || 'cisco_ios',
      variables: Array.isArray(b?.variables) ? b.variables.join(', ') : (b?.variables || 'service_id'),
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
      const b = body as Partial<CommandTemplate> & { device_model?: string; body?: string; is_active?: boolean; variables?: string | string[] }
      if (b.content !== undefined || b.body !== undefined) {
        const forbidden = findForbiddenKeywords(b.content ?? b.body ?? '')
        if (forbidden.length > 0) {
          throw new Error(`API 400: forbidden keyword in template body: ${forbidden[0]}`)
        }
      }
      if (b.name !== undefined) template.name = b.name
      if (b.model !== undefined || b.device_model !== undefined) {
        template.model = b.model ?? b.device_model ?? template.model
        template.device_type = template.model
      }
      if (b.action !== undefined) { template.action = b.action; template.purpose = b.action; template.purpose_fa = b.action; template.purpose_en = b.action }
      if (b.content !== undefined || b.body !== undefined) template.content = b.content ?? b.body ?? template.content
      if (b.purpose !== undefined) { template.purpose = b.purpose; template.purpose_fa = b.purpose; template.purpose_en = b.purpose }
      // Round 3 item 3 clarification: the edit form sends the shell
      // variables together with the body (the real backend requires
      // both) — accept an array (real shape) or a string (mock shape).
      if (b.variables !== undefined) {
        template.variables = Array.isArray(b.variables) ? b.variables.join(', ') : b.variables
      }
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
      if (b.content !== undefined) {
        const forbidden = findForbiddenKeywords(b.content)
        if (forbidden.length > 0) {
          throw new Error(`API 400: forbidden keyword in template body: ${forbidden[0]}`)
        }
      }
      if (b.name !== undefined) template.name = b.name
      if (b.model !== undefined) { template.model = b.model; template.device_type = b.model }
      if (b.device_type !== undefined) { template.device_type = b.device_type; template.model = b.device_type }
      if (b.action !== undefined) { template.action = b.action; template.purpose = b.action; template.purpose_fa = b.action; template.purpose_en = b.action }
      if (b.content !== undefined) template.content = b.content
      if (b.purpose !== undefined) { template.purpose = b.purpose; template.purpose_fa = b.purpose; template.purpose_en = b.purpose }
      if (b.variables !== undefined) {
        template.variables = Array.isArray(b.variables) ? b.variables.join(', ') : b.variables
      }
      if (b.enabled !== undefined) {
        template.enabled = b.enabled
        template.status = b.enabled ? 'approved' : 'draft'
      }
      return { status: 'ok', template }
    }
    return template ? { template } : {}
  }
  // Round 3 item 3: POST /policies/create — a new policy rule (quota
  // condition → action) appears in the policies list immediately.
  if (clean.includes('/policies/create')) {
    const b = body as { name?: string; action?: string; quota_percent_trigger?: number | string; is_active?: boolean; template_version_id?: number | null; release_template_version_id?: number | null } | undefined
    const policy = {
      id: nextPolicyId,
      name: b?.name || `Quota-${nextPolicyId}`,
      name_fa: b?.name || `Quota-${nextPolicyId}`, name_en: b?.name || `Quota-${nextPolicyId}`,
      action: b?.action || 'throttle',
      quota_percent_trigger: Number(b?.quota_percent_trigger ?? 100),
      is_active: b?.is_active ?? true,
      template_version_id: b?.template_version_id ?? null,
      release_template_version_id: b?.release_template_version_id ?? null,
    }
    nextPolicyId += 1
    policies.push(policy)
    return { status: 'created', policy }
  }
  // Round 3 item 3 clarification: full policy CRUD — update (PATCH
  // /policies/<id>/update), delete (DELETE /policies/<id>/delete) and
  // a toggle that actually flips the stored is_active (the old stub
  // always answered is_active:false without mutating anything).
  if (clean.match(/\/policies\/\d+\/update/)) {
    const id = Number((clean.match(/\/policies\/(\d+)\/update/) || [])[1])
    const policy = policies.find((p) => p.id === id)
    if (policy && body) {
      const b = body as Partial<typeof policy>
      if (b.name !== undefined) { policy.name = b.name; policy.name_fa = b.name; policy.name_en = b.name }
      if (b.action !== undefined) policy.action = b.action
      if (b.quota_percent_trigger !== undefined) policy.quota_percent_trigger = Number(b.quota_percent_trigger)
      if (b.is_active !== undefined) policy.is_active = b.is_active
      if (b.template_version_id !== undefined) policy.template_version_id = b.template_version_id
      if (b.release_template_version_id !== undefined) policy.release_template_version_id = b.release_template_version_id
      return { status: 'ok', policy }
    }
    return policy ? { policy } : {}
  }
  if (clean.match(/\/policies\/\d+\/delete/)) {
    const id = Number((clean.match(/\/policies\/(\d+)\/delete/) || [])[1])
    policies = policies.filter((p) => p.id !== id)
    return { status: 'deleted' }
  }
  if (clean.match(/\/policies\/\d+\/toggle/)) {
    const id = Number((clean.match(/\/policies\/(\d+)\/toggle/) || [])[1])
    const policy = policies.find((p) => p.id === id)
    const wanted = (body as { is_active?: boolean } | undefined)?.is_active
    if (policy) {
      policy.is_active = wanted !== undefined ? wanted : !policy.is_active
    }
    return { status: 'ok', is_active: policy ? policy.is_active : false }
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
        policy: policy ? { id: policy.id, name: policy.name, name_fa: policy.name_fa ?? policy.name, name_en: policy.name_en ?? policy.name, action: own.action } : null,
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
        policy: { id: policy.id, name: policy.name, name_fa: policy.name_fa ?? policy.name, name_en: policy.name_en ?? policy.name, action: policy.action },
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
        policy: ipolicy ? { id: ipolicy.id, name: ipolicy.name, name_fa: ipolicy.name_fa ?? ipolicy.name, name_en: ipolicy.name_en ?? ipolicy.name, action: inherited.action } : null,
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
    const b = body as { name?: string; description?: string; default_policy_id?: number | null; action_type?: string; traffic_basis?: string } | undefined
    const group: MockGroup = {
      id: nextGroupId, name: b?.name || `Group-${nextGroupId}`,
      name_fa: b?.name || `Group-${nextGroupId}`, name_en: b?.name || `Group-${nextGroupId}`,
      description: b?.description || '', description_fa: b?.description || '', description_en: b?.description || '',
      default_policy_id: b?.default_policy_id ?? null,
      member_ids: [], action_type: b?.action_type || 'notify',
      traffic_basis: (b?.traffic_basis as MockGroup['traffic_basis']) || 'both',
    }
    nextGroupId += 1
    mockGroups.push(group)
    return { status: 'created', group: groupRow(group) }
  }
  if (clean.match(/\/service-groups\/\d+$/)) {
    const groupId = Number(clean.split('/')[2])
    const group = mockGroups.find((g) => g.id === groupId)
    if (!group) return {}
    if (body && !(body as { _method?: string })._method) {
      const b = body as { name?: string; description?: string; default_policy_id?: number | null; action_type?: string; traffic_basis?: string }
      if (b.name !== undefined) { group.name = b.name; group.name_fa = b.name; group.name_en = b.name }
      if (b.description !== undefined) { group.description = b.description; group.description_fa = b.description; group.description_en = b.description }
      if (b.default_policy_id !== undefined) group.default_policy_id = b.default_policy_id
      if (b.action_type !== undefined) group.action_type = b.action_type
      if (b.traffic_basis !== undefined) group.traffic_basis = b.traffic_basis as MockGroup['traffic_basis']
    }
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
    if ((body as { _method?: string } | undefined)?._method === 'DELETE') {
      policies = policies.filter((p) => p.id !== policyId)
      return { status: 'ok' }
    }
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
    const b = body as { name?: string; hostname?: string; role?: string; device_type?: string; address?: string; status?: string; is_active?: boolean; mgmt_ip?: string; mgmt_port?: number; model?: string; netflow_version?: string; export_destination?: string; sampling_rate?: number; ssh_username_ref?: string; ssh_key_ref?: string; notes?: string; ssh_username?: string; ssh_password?: string; nfsen_source_id?: string | null } | undefined
    // A device (hostname/role/device_type) vs a router (mgmt_ip +
    // NetFlow profile): both are created through this endpoint; the
    // shape of the body decides which list grows.
    if (b?.hostname || b?.role || b?.device_type) {
      const device = {
        id: nextDeviceId, hostname: b.hostname || b.name || `dev-${nextDeviceId}`,
        role: b.role || b.device_type || 'router', address: b.address || b.mgmt_ip || '',
        status: b.status || (b.is_active === false ? 'suspended' : 'active'),
        mgmt_port: b.mgmt_port ?? 22,
        // Round 3: the assigned NfSen server + SSH username. The
        // password is NEVER stored in mock state (presence-only,
        // exactly like the real backend).
        nfsen_source_id: b.nfsen_source_id ?? null,
        ssh_username: b.ssh_username || null,
        credential_set: Boolean(b.ssh_username || b.ssh_password),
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
  // Round 3 — device connection test (mock): the demo has no real
  // devices, so nothing is actually contacted. The result is honest
  // about that (mock: true, ssh_attempted: false — TCP reachability
  // only, like the real backend without paramiko). Must precede the
  // generic /devices/<id> handler below.
  if (clean === '/devices/test-connection') {
    const b = body as { mgmt_ip?: string; mgmt_port?: number } | undefined
    if (!b?.mgmt_ip) throw new Error('mgmt_ip must be a valid IP address')
    return {
      device_id: null, host: b.mgmt_ip, port: b.mgmt_port ?? 22, ok: true,
      method: 'tcp', ssh_attempted: false, ssh_available: false,
      tcp_reachable: true, ssh_banner: null, error: null, mock: true,
      detail: `Mock: TCP connection to ${b.mgmt_ip}:${b.mgmt_port ?? 22} succeeded (demo data — no real device was contacted). No SSH authentication was attempted (TCP reachability only).`,
    }
  }
  if (clean.match(/^\/devices\/\d+\/test-connection$/)) {
    const deviceId = Number(clean.split('/')[2])
    const device = devices.find((d) => d.id === deviceId)
    if (!device) throw new Error('device not found')
    return {
      device_id: device.id, host: device.address, port: device.mgmt_port ?? 22,
      ok: true, method: 'tcp', ssh_attempted: false, ssh_available: false,
      tcp_reachable: true, ssh_banner: null, error: null, mock: true,
      detail: `Mock: TCP connection to ${device.address}:${device.mgmt_port ?? 22} succeeded (demo data — no real device was contacted). No SSH authentication was attempted (TCP reachability only).`,
    }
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
      const b = body as { hostname?: string; name?: string; role?: string; device_type?: string; address?: string; mgmt_ip?: string; mgmt_port?: number; status?: string; is_active?: boolean; ssh_username?: string; ssh_password?: string; nfsen_source_id?: string | null }
      if (b.hostname !== undefined || b.name !== undefined) device.hostname = b.hostname ?? b.name ?? device.hostname
      if (b.role !== undefined || b.device_type !== undefined) device.role = b.role ?? b.device_type ?? device.role
      if (b.address !== undefined || b.mgmt_ip !== undefined) device.address = b.address ?? b.mgmt_ip ?? device.address
      if (b.mgmt_port !== undefined) device.mgmt_port = b.mgmt_port
      if (b.status !== undefined) device.status = b.status
      if (b.is_active !== undefined) device.status = b.is_active ? 'active' : 'suspended'
      // Round 3: NfSen server assignment + SSH username (the password
      // is never stored — credential_set is presence-only).
      if (b.nfsen_source_id !== undefined) device.nfsen_source_id = b.nfsen_source_id
      if (b.ssh_username !== undefined && b.ssh_username) {
        device.ssh_username = b.ssh_username
        device.credential_set = true
      }
      if (b.ssh_password) device.credential_set = true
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
  if (clean.includes('/settings/panel-name')) {
    // Public (no session), like the real GET /settings/panel-name:
    // both names resolved against the built-in defaults.
    return {
      panel_name_fa: mockSiteSettings.panel_name_fa.trim() || DEFAULT_PANEL_NAME_FA,
      panel_name_en: mockSiteSettings.panel_name_en.trim() || DEFAULT_PANEL_NAME_EN,
    }
  }
  if (clean.includes('/settings/site/update')) {
    const b = body as { panel_domain?: string; panel_name_fa?: string; panel_name_en?: string } | undefined
    // Each key is applied only when present (partial-update contract,
    // like the backend): a PUT carrying only panel names must not wipe
    // the stored domain, and vice versa.
    if (b && 'panel_domain' in b) {
      const value = (b.panel_domain || '').trim()
      if (value) {
        if (!/^https?:\/\/[^/]+$/.test(value.replace(/\/+$/, ''))) throw new Error('panel_domain must be a valid http(s) URL')
        mockSiteSettings = { ...mockSiteSettings, panel_domain: value.replace(/\/+$/, '') }
      } else {
        mockSiteSettings = { ...mockSiteSettings, panel_domain: '' }
      }
    }
    // Panel display name: a provided value (even empty, which clears the
    // override back to the default) replaces the stored one; an absent
    // key keeps it — same partial-update contract as the backend.
    if (b && 'panel_name_fa' in b) {
      mockSiteSettings = { ...mockSiteSettings, panel_name_fa: String(b.panel_name_fa ?? '').trim() }
    }
    if (b && 'panel_name_en' in b) {
      mockSiteSettings = { ...mockSiteSettings, panel_name_en: String(b.panel_name_en ?? '').trim() }
    }
    return { ...mockSiteSettings }
  }
  if (clean.includes('/settings/site')) return { ...mockSiteSettings }
  if (clean.match(/\/customers\/\d+$/)) {
    const id = Number(clean.split('/').pop())
    const customer = customers.find((c) => c.id === id)
    return customer ? { customer: customerDetail(customer) } : {}
  }
  if (clean.includes('/customers')) {
    const q = (query.get('q') || '').toLowerCase()
    const status = query.get('status') || ''
    return {
      customers: customers.map(customerRow).filter((c) =>
        (!q || String(c.display_name ?? '').toLowerCase().includes(q)
          || String(c.email ?? '').toLowerCase().includes(q)
          || String(c.mobile ?? '').includes(q)
          || String(c.whmcs_user_id ?? '').includes(q))
        && (!status || c.status === status)),
    }
  }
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
    const b = body as { public_id?: string; package?: string; monthly_quota_bytes?: number; monthly_quota_gb?: number; customer?: string; customer_name?: string; customer_id?: number | string; status?: string; origin?: string; interface_on_device?: string; router_device?: string; shaped_bandwidth_mbps?: number | null; ip_range?: string; interface_type?: 'port-channel' | 'vlan' | 'ethernet'; quota_direction?: ServiceItem['quota_direction'] }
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
      interface_on_device: b.interface_on_device, router_device: b.router_device,
      shaped_bandwidth_mbps: b.shaped_bandwidth_mbps ?? null,
      ip_range: b.ip_range, interface_type: b.interface_type,
      quota_direction: b.quota_direction ?? null,
    }
    nextManualServiceId += 1
    services.push(service)
    return { status: 'created', service: serviceRowWithBasis(service) }
  }
  if (clean.match(/\/services\/\d+\/(suspend|unsuspend)/)) {
    const id = Number(clean.split('/')[2])
    const service = services.find((s) => Number(s.id) === id)
    if (service) service.status = clean.includes('/suspend') && !clean.includes('/unsuspend') ? 'suspended' : 'active'
    return { status: 'ok', service: service ?? null }
  }
  // Core spec (user, 2026-12-01) — provision / release, DEMO MOCK.
  // POST /services/<id>/provision («راه اندازی سرویس»): with a Shape
  // set and != 0 the Shape shell is "run" and its FULL output is
  // logged to shellExecutions; with Shape 0/unset the service is
  // marked provisioned with NO shell run. Everything here is
  // SIMULATED (simulated:true on the execution row) — no device is
  // ever contacted from the demo.
  if (clean.match(/\/services\/\d+\/provision/)) {
    const id = Number(clean.split('/')[2])
    const service = services.find((s) => Number(s.id) === id)
    if (!service) return { status: 'not_found' }
    const shape = service.shaped_bandwidth_mbps ?? null
    service.provisioned_at = new Date().toISOString()
    if (service.status === 'pending') service.status = 'active'
    if (shape === null || shape === 0) {
      return {
        provisioned: true, shell_executed: false,
        reason: 'no Shape limit set (shaped_bandwidth_mbps is 0/unset) — no shell was run',
        execution_id: null,
        operation: { operation_id: `op-mock-provision-${id}`, status: 'succeeded' },
      }
    }
    const [mode, number] = splitMockInterface(service.interface_on_device ?? '')
    const commands = [
      `show run interface ${mode} ${number}`,
      'conf t',
      `interface ${mode} ${number}`,
      `service-policy output ${shape}m`,
      'end',
      'copy run st',
      `show run interface ${mode} ${number}`,
    ]
    const output = '[simulated — demo mock, no device contacted]\n' + commands
      .map((c) => `router# ${c}\n<simulated output for ${c}>`).join('\n')
    const executionId = Math.max(0, ...shellExecutions.map((e) => e.id)) + 1
    shellExecutions.unshift({
      id: executionId, template: 'PROVISION-SHAPE', device: service.router_device ?? '',
      service: service.public_id, mode: 'execute', status: 'ok',
      created_at: new Date().toISOString(), simulated: true, output,
    })
    return {
      provisioned: true, shell_executed: true, execution_id: executionId,
      output_tail: output.slice(-500),
      operation: { operation_id: `op-mock-provision-${id}`, status: 'succeeded' },
    }
  }
  // POST /services/<id>/release («آزاد سازی», core spec): runs the
  // PAIRED release shell of the limiting action that fired — in the
  // mock, a limiting execution is a mode:'execute' AUTODS-THROTTLE /
  // AUTODS-SUSPEND row for this service. Nothing fired → a plain
  // no-op with a reason, never a fake release.
  if (clean.match(/\/services\/\d+\/release/)) {
    const id = Number(clean.split('/')[2])
    const service = services.find((s) => Number(s.id) === id)
    if (!service) return { status: 'not_found' }
    const limiting = shellExecutions.find((e) => e.service === service.public_id
      && e.mode === 'execute' && (e.template === 'AUTODS-THROTTLE' || e.template === 'AUTODS-SUSPEND'))
    if (!limiting) {
      return {
        released: false, reason_code: 'no_limiting_action',
        reason: 'no limiting action was executed for this service — nothing to release (demo mock)',
        execution_id: null,
      }
    }
    const [mode, number] = splitMockInterface(service.interface_on_device ?? '')
    const shape = service.shaped_bandwidth_mbps ?? 0
    const commands = [
      'conf t',
      `interface ${mode} ${number}`,
      `no service-policy output ${shape}m`,
      'end',
      'copy run st',
    ]
    const output = '[simulated — demo mock, no device contacted]\n' + commands
      .map((c) => `router# ${c}\n<simulated output for ${c}>`).join('\n')
    const executionId = Math.max(0, ...shellExecutions.map((e) => e.id)) + 1
    shellExecutions.unshift({
      id: executionId, template: 'RELEASE-SHAPE', device: service.router_device ?? '',
      service: service.public_id, mode: 'execute', status: 'ok',
      created_at: new Date().toISOString(), simulated: true, output,
    })
    return {
      released: true, reason_code: 'released',
      reason: `release shell of the limiting action '${limiting.template}' ran (simulated)`,
      execution_id: executionId, limiting_execution_id: limiting.id,
      output_tail: output.slice(-500),
    }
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
      // The live simulation holds its own snapshot of the services:
      // drop the id there too, so the deleted service stops
      // accumulating usage and can never resurface on the next tick.
      // (getLiveMockState seeds lazily; the seed reads the mock array
      // AFTER this splice, so a first seed here is already consistent.)
      const live = getLiveMockState()
      for (let i = live.services.length - 1; i >= 0; i--) {
        if (live.services[i].id === id) live.services.splice(i, 1)
      }
      return { status: 'ok' }
    }
    if (body && service) {
      const b = body as { package?: string; monthly_quota_bytes?: number; monthly_quota_gb?: number; customer?: string; status?: string; seized_reason?: string | null; interface_on_device?: string; router_device?: string; shaped_bandwidth_mbps?: number | null; ip_range?: string; interface_type?: 'port-channel' | 'vlan' | 'ethernet'; quota_direction?: ServiceItem['quota_direction'] }
      if (b.interface_on_device !== undefined) service.interface_on_device = b.interface_on_device
      if (b.router_device !== undefined) service.router_device = b.router_device
      if (b.shaped_bandwidth_mbps !== undefined) service.shaped_bandwidth_mbps = b.shaped_bandwidth_mbps
      if (b.ip_range !== undefined) service.ip_range = b.ip_range
      if (b.interface_type !== undefined) service.interface_type = b.interface_type
      if (b.package !== undefined) service.package = b.package
      if (b.monthly_quota_bytes !== undefined) service.monthly_quota_bytes = b.monthly_quota_bytes
      if (b.monthly_quota_gb !== undefined) service.monthly_quota_bytes = gib(b.monthly_quota_gb)
      if (b.customer !== undefined) service.customer = b.customer
      if (b.status !== undefined) service.status = b.status
      if (b.seized_reason !== undefined) service.seized_reason = b.seized_reason
      if (b.quota_direction !== undefined) service.quota_direction = b.quota_direction
      return { status: 'ok', service: serviceRowWithBasis(service) }
    }
    return service || {}
  }
  if (clean.includes('/services')) return { services: services.map(serviceRowWithBasis) }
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
  // Admins CRUD (round 3, item 9): permission-gated like the backend
  // (admins.create / update / delete, admins.manage implies all).
  // These branches must precede the generic '/admins' list branch.
  if (clean === '/admins/create' && body) {
    if (!mockCanAdmin('admins.create')) throw new Error('API 403')
    const b = body as { username?: string; email?: string; full_name?: string; role_codes?: string[] }
    if (!b?.username || !b?.email) throw new Error('username and email are required')
    const row = {
      id: nextAdminId, username: b.username, email: b.email,
      full_name: b.full_name || b.username,
      full_name_fa: b.full_name || b.username, full_name_en: b.full_name || b.username,
      role: b.role_codes?.[0] || 'operator', is_active: true,
    }
    nextAdminId += 1
    admins.push(row)
    return row
  }
  if (clean.match(/^\/admins\/\d+\/update$/) && body) {
    if (!mockCanAdmin('admins.update')) throw new Error('API 403')
    const id = Number(clean.split('/')[2])
    const row = admins.find((a) => a.id === id)
    if (!row) throw new Error('admin not found')
    const b = body as { email?: string; full_name?: string; role_codes?: string[] }
    if (b?.email) row.email = b.email
    if (b?.full_name) { row.full_name = b.full_name; row.full_name_fa = b.full_name; row.full_name_en = b.full_name }
    if (b?.role_codes?.[0]) row.role = b.role_codes[0]
    return row
  }
  if (clean.match(/^\/admins\/\d+$/) && (body as { _method?: string } | undefined)?._method === 'DELETE') {
    if (!mockCanAdmin('admins.delete')) throw new Error('API 403')
    const id = Number(clean.split('/').pop())
    if (id === mockCurrentMe.id) throw new Error('cannot delete yourself')
    const row = admins.find((a) => a.id === id)
    if (!row) throw new Error('admin not found')
    if (row.role === 'super_admin' && !admins.some((a) => a.id !== id && a.role === 'super_admin')) {
      throw new Error('cannot delete the last active Super Admin')
    }
    admins = admins.filter((a) => a.id !== id)
    return { status: 'deleted' }
  }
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
      ...auditLogs.map((log) => ({ id: `audit-${log.id}`, type: 'audit', user: log.actor, action: log.action, target: log.target, target_fa: log.target_fa ?? log.target, target_en: log.target_en ?? log.target, time: log.created_at })),
      ...systemLogs.map((log) => ({ id: `system-${log.id}`, type: 'system', user: 'system', action: log.level, target: log.message, target_fa: log.message_fa ?? log.message, target_en: log.message_en ?? log.message, time: log.created_at })),
    ].filter((item) =>
      (!type || item.type === type)
      && (!user || item.user.toLowerCase().includes(user))
      && (!from || item.time.slice(0, 10) >= from)
      && (!to || item.time.slice(0, 10) <= to)
      // Round 17 group B, item 3: free-text `q` also matches the actor
      // name, mirroring the backend's actor-username search.
      && (!q || item.action.toLowerCase().includes(q) || item.target.toLowerCase().includes(q)
        || item.user.toLowerCase().includes(q)))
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
  if (clean === '/settings/webhooks/test-send') {
    // Backend contract (test_send_webhook): POST {event} (required,
    // one of the outbound events) -> {ok, status, error}.
    const event = (body as { event?: string } | undefined)?.event ?? ''
    if (!(WEBHOOK_EVENTS as readonly string[]).includes(event)) {
      return { ok: false, status: null, error: `unknown outbound event: ${event}` }
    }
    const out = mockWebhooksSettings.outbound
    if (!out.enabled) {
      return { ok: false, status: null, error: 'outbound webhooks disabled' }
    }
    if (!out.url) {
      return { ok: false, status: null, error: 'outbound webhook url not configured' }
    }
    mockWebhookDeliveries = [
      {
        id: nextWebhookDeliveryId, direction: 'outbound', event,
        status: 'delivered', attempts: 1, created_at: new Date().toISOString(), target_or_source: out.url,
      },
      ...mockWebhookDeliveries,
    ]
    nextWebhookDeliveryId += 1
    return { ok: true, status: 200, error: null }
  }
  if (clean === '/settings/webhooks/deliveries') {
    const direction = query.get('direction') || ''
    const event = query.get('event') || ''
    const status = query.get('status') || ''
    return {
      items: mockWebhookDeliveries.filter((d) =>
        (!direction || d.direction === direction)
        && (!event || d.event === event)
        && (!status || d.status === status)),
    }
  }
  if (clean === '/settings/webhooks' && body) {
    const b = body as {
      enabled?: boolean; url?: string; events?: string[]; secret?: string
      outbound?: { enabled?: boolean; url?: string; events?: string[]; secret?: string }
      inbound?: { enabled?: boolean; accepted_events?: string[]; secret?: string }
    } | undefined
    // Secrets are write-only: a PUT stores the value (secret_configured)
    // and NEVER returns it — exactly like the backend. There is no
    // regenerate_secret on the backend (the field is dropped by the
    // serializer); the frontend generates the new secret client-side
    // and PUTs it as `secret`.
    if (b?.outbound) {
      const o = mockWebhooksSettings.outbound
      if (b.outbound.enabled !== undefined) o.enabled = b.outbound.enabled
      if (b.outbound.url !== undefined) o.url = b.outbound.url
      if (Array.isArray(b.outbound.events)) o.events = [...b.outbound.events]
      if (b.outbound.secret) o.secret_configured = true
      mockWebhooksSettings.enabled = o.enabled
      mockWebhooksSettings.url = o.url
      mockWebhooksSettings.events = [...o.events]
      mockWebhooksSettings.secret_configured = o.secret_configured
    }
    if (b?.inbound) {
      const i = mockWebhooksSettings.inbound
      if (b.inbound.enabled !== undefined) i.enabled = b.inbound.enabled
      if (Array.isArray(b.inbound.accepted_events)) i.accepted_events = [...b.inbound.accepted_events]
      if (b.inbound.secret) i.secret_configured = true
    }
    // Legacy flat shape also accepted (treated as outbound, like the backend).
    if (b?.enabled !== undefined && !b?.outbound) mockWebhooksSettings.enabled = b.enabled
    if (b?.url !== undefined && !b?.outbound) mockWebhooksSettings.url = b.url
    if (Array.isArray(b?.events) && !b?.outbound) mockWebhooksSettings.events = [...b.events]
    if (b?.secret && !b?.outbound) mockWebhooksSettings.secret_configured = true
    return { ...webhooksOut() }
  }
  if (clean.includes('/settings/webhooks/update')) {
    const b = body as { enabled?: boolean; url?: string; events?: string[]; secret?: string; outbound?: { enabled?: boolean; url?: string; events?: string[]; secret?: string }; inbound?: { enabled?: boolean; accepted_events?: string[]; secret?: string } } | undefined
    if (b?.outbound) {
      const o = mockWebhooksSettings.outbound
      if (b.outbound.enabled !== undefined) o.enabled = b.outbound.enabled
      if (b.outbound.url !== undefined) o.url = b.outbound.url
      if (Array.isArray(b.outbound.events)) o.events = [...b.outbound.events]
      if (b.outbound.secret) o.secret_configured = true
      mockWebhooksSettings.enabled = o.enabled
      mockWebhooksSettings.url = o.url
      mockWebhooksSettings.events = [...o.events]
      mockWebhooksSettings.secret_configured = o.secret_configured
    }
    if (b?.inbound) {
      const i = mockWebhooksSettings.inbound
      if (b.inbound.enabled !== undefined) i.enabled = b.inbound.enabled
      if (Array.isArray(b.inbound.accepted_events)) i.accepted_events = [...b.inbound.accepted_events]
      if (b.inbound.secret) i.secret_configured = true
    }
    if (b?.enabled !== undefined && !b?.outbound) mockWebhooksSettings.enabled = b.enabled
    if (b?.url !== undefined && !b?.outbound) mockWebhooksSettings.url = b.url
    if (Array.isArray(b?.events) && !b?.outbound) mockWebhooksSettings.events = [...b.events]
    if (b?.secret && !b?.outbound) mockWebhooksSettings.secret_configured = true
    return { ...webhooksOut() }
  }
  if (clean.includes('/settings/webhooks')) return { ...webhooksOut() }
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
  // §17 per-admin preferences (theme + calendar + weather location):
  // GET returns the stored row; a PUT body merges only the fields it
  // carries (partial-update contract, like the backend) — a null
  // weather_city clears the profile location back to the default.
  if (clean === '/users/me/preferences') {
    if (body) {
      const b = body as Record<string, unknown>
      if (typeof b.theme_mode === 'string') mockMyPreferences = { ...mockMyPreferences, theme_mode: b.theme_mode }
      if (typeof b.theme_preset === 'string') mockMyPreferences = { ...mockMyPreferences, theme_preset: b.theme_preset }
      if (b.theme_custom && typeof b.theme_custom === 'object') {
        mockMyPreferences = { ...mockMyPreferences, theme_custom: b.theme_custom as typeof mockMyPreferences.theme_custom }
      }
      if (typeof b.calendar_system === 'string') mockMyPreferences = { ...mockMyPreferences, calendar_system: b.calendar_system }
      // Animation scope (user, 2026-12-06): the mock user is the demo
      // admin, so a scope flip is accepted. Applied BEFORE the parts
      // routing below, so a combined PUT routes its parts by the new
      // scope; a scope-only PUT touches neither parts store.
      if (b.animation_scope === 'global' || b.animation_scope === 'per_admin') {
        mockMyPreferences = { ...mockMyPreferences, animation_scope: b.animation_scope }
      }
      if (b.animation_parts && typeof b.animation_parts === 'object') {
        const parts = b.animation_parts as typeof mockMyPreferences.animation_parts
        if (mockMyPreferences.animation_scope === 'global') {
          mockGlobalAnimationParts = { ...parts }
        } else {
          mockMyPreferences = { ...mockMyPreferences, animation_parts: parts }
        }
      }
      if ('weather_city' in b || 'weather_country' in b || 'weather_latitude' in b || 'weather_longitude' in b) {
        const city = b.weather_city == null ? null : String(b.weather_city)
        const country = b.weather_country == null ? null : String(b.weather_country)
        const latitude = b.weather_latitude == null ? null : Number(b.weather_latitude)
        const longitude = b.weather_longitude == null ? null : Number(b.weather_longitude)
        if (city && (latitude == null || longitude == null || Number.isNaN(latitude) || Number.isNaN(longitude))) {
          throw new Error('weather_city requires weather_latitude and weather_longitude')
        }
        mockMyPreferences = {
          ...mockMyPreferences,
          weather_city: city || null,
          weather_country: country || null,
          weather_latitude: city ? latitude : null,
          weather_longitude: city ? longitude : null,
        }
      }
    }
    // GET returns the EFFECTIVE parts: the global set while the scope
    // is global, else this row's own set.
    const effectiveParts = mockMyPreferences.animation_scope === 'global' ? mockGlobalAnimationParts : mockMyPreferences.animation_parts
    return { ...mockMyPreferences, theme_custom: { ...mockMyPreferences.theme_custom }, animation_parts: { ...effectiveParts } }
  }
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
  // Default weather location (Settings, main admin): GET returns the
  // stored default (Tehran initially); PUT persists it. A city always
  // carries coordinates — the picker only offers suggestions.
  if (clean === '/settings/weather/update') {
    const b = body as { city?: unknown; country?: unknown; latitude?: unknown; longitude?: unknown } | undefined
    if (b) {
      const city = String(b.city ?? '').trim()
      const country = String(b.country ?? '').trim()
      const latitude = Number(b.latitude)
      const longitude = Number(b.longitude)
      if (!city) throw new Error('city is required')
      if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90) throw new Error('latitude must be -90..90')
      if (!Number.isFinite(longitude) || longitude < -180 || longitude > 180) throw new Error('longitude must be -180..180')
      mockWeatherDefault = { city, country, latitude, longitude }
    }
    return { ...mockWeatherDefault }
  }
  if (clean === '/settings/weather') return { ...mockWeatherDefault }
  // Multi-provider weather: GET/PUT /settings/weather/provider
  // (api_key omitted keeps the stored key, empty clears it),
  // POST /settings/weather/test (mock success for the default city),
  // GET /weather/current (mock live payload — demo uses the free
  // provider, no real keys).
  if (clean === '/settings/weather/provider') {
    if (body) {
      const b = body as { provider?: unknown; api_key?: unknown }
      if (typeof b.provider === 'string') {
        if (!['open-meteo', 'openweathermap', 'weatherapi'].includes(b.provider)) {
          throw new Error('provider must be open-meteo, openweathermap or weatherapi')
        }
        mockWeatherProvider = { ...mockWeatherProvider, provider: b.provider }
      }
      if ('api_key' in b) {
        if (b.api_key == null || b.api_key === '') {
          mockWeatherProvider = { ...mockWeatherProvider, has_key: false, key_hint: null, key: '' }
        } else {
          const key = String(b.api_key)
          mockWeatherProvider = {
            ...mockWeatherProvider, has_key: true, key_hint: `••••${key.slice(-4)}`, key,
          }
        }
      }
    }
    const { provider, has_key, key_hint } = mockWeatherProvider
    return { provider, has_key, key_hint }
  }
  if (clean === '/settings/weather/test') {
    return { ok: true, kind: 'clear', temperature_c: 22, city: mockWeatherDefault.city }
  }
  if (clean === '/weather/current') {
    return {
      kind: 'clear', wind_speed_kmh: 5.1, wind_direction_deg: 266, temperature_c: 22,
      provider: mockWeatherProvider.provider, fallback_used: false, source: 'live',
    }
  }
  if (clean.includes('/settings')) return settings
  if (clean.includes('/auth/me')) {
    return {
      id: mockCurrentMe.id, username: 'demo', email: 'demo@autods.local', full_name: 'Demo',
      totp_enabled: mockTwoFaOn, roles: mockCurrentMe.roles, permissions: mockCurrentMe.permissions,
    }
  }
  // ---------- active sessions (round 18) ----------
  // Admin branches first: '/auth/sessions/admin' is a prefix of the
  // terminate-user / single-terminate paths too.
  if (clean === '/auth/sessions/admin/terminate-user') {
    if (!mockCanAdminSessions()) throw new Error('API 403')
    const userId = (body as { user_id?: number } | undefined)?.user_id
    mockAdminSessions = mockAdminSessions.filter((s) => s.user.id !== userId)
    return { status: 'ok' }
  }
  if (clean.match(/^\/auth\/sessions\/admin\/[^/]+$/) && (body as { _method?: string } | undefined)?._method === 'DELETE') {
    if (!mockCanAdminSessions()) throw new Error('API 403')
    const id = clean.split('/').pop()
    mockAdminSessions = mockAdminSessions.filter((s) => s.id !== id)
    return { status: 'ok' }
  }
  if (clean === '/auth/sessions/admin') {
    // GET is permissive in the mock (same convention as GET /admins):
    // the page gates display for non-admins, and the real backend
    // enforces 403. Mutations below DO enforce, server-side-style.
    const needle = (query.get('user') || '').trim().toLowerCase()
    const sessions = needle
      ? mockAdminSessions.filter((s) => s.user.username.toLowerCase().includes(needle))
      : mockAdminSessions
    return { sessions: [...sessions] }
  }
  if (clean === '/auth/sessions/terminate-others') {
    mockOwnSessions = mockOwnSessions.filter((s) => s.is_current)
    return { status: 'ok' }
  }
  if (clean.match(/^\/auth\/sessions\/[^/]+$/) && (body as { _method?: string } | undefined)?._method === 'DELETE') {
    const id = clean.split('/').pop()
    mockOwnSessions = mockOwnSessions.filter((s) => s.id !== id)
    return { status: 'ok' }
  }
  if (clean === '/auth/sessions') {
    return { sessions: [...mockOwnSessions] }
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
  // GAP 1 + GAP 2 public login endpoints (mirror the Django backend):
  // social config (never a secret), captcha config, custom challenge,
  // and mock social sign-in (demo only — the real providers are
  // verified server-side in production).
  if (clean.includes('/auth/social-config')) {
    return {
      telegram_enabled: mockSocialLoginSettings.telegram_enabled && mockSocialLoginSettings.telegram_bot_username !== '',
      telegram_bot_username: mockSocialLoginSettings.telegram_bot_username,
      telegram_configured: mockSocialLoginSettings.telegram_enabled && mockSocialLoginSettings.telegram_bot_username !== '' && mockSocialLoginSettings.telegram_bot_token_configured,
      google_enabled: mockSocialLoginSettings.google_enabled && mockSocialLoginSettings.google_client_id !== '',
      google_client_id: mockSocialLoginSettings.google_client_id,
      google_configured: mockSocialLoginSettings.google_enabled && mockSocialLoginSettings.google_client_id !== '' && mockSocialLoginSettings.google_client_secret_configured,
    }
  }
  if (clean.includes('/auth/captcha/config')) {
    const enabled = mockCaptchaSettings.enabled && mockCaptchaSettings.provider !== 'off'
    return {
      enabled,
      provider: enabled ? mockCaptchaSettings.provider : 'off',
      site_key: mockCaptchaSettings.recaptcha_site_key,
      secret_configured: mockCaptchaSettings.recaptcha_secret_configured,
      custom_models: [...mockCaptchaSettings.custom_models],
    }
  }
  if (clean.includes('/auth/captcha/challenge')) {
    if (!(mockCaptchaSettings.enabled && mockCaptchaSettings.provider === 'custom')) {
      throw new Error('custom captcha is not enabled')
    }
    const a = 1 + Math.floor(Math.random() * 9)
    const b = 1 + Math.floor(Math.random() * 9)
    const plus = Math.random() < 0.5
    const answer = plus ? String(a + b) : String(Math.max(a, b) - Math.min(a, b))
    const question = plus ? `${a} + ${b} = ?` : `${Math.max(a, b)} - ${Math.min(a, b)} = ?`
    mockCaptchaChallenge = { id: `mock-challenge-${Date.now()}-${Math.floor(Math.random() * 1e6)}`, answer }
    return { challenge_id: mockCaptchaChallenge.id, question, model: 'math' }
  }
  if (clean.includes('/auth/social/telegram') || clean.includes('/auth/social/google')) {
    return { status: 'ok', token: 'mock-token', username: 'demo', email: 'demo@autods.local' }
  }
  if (clean.includes('/auth/login')) {
    // Mock captcha enforcement (mirrors the backend): when captcha is
    // enabled the login is refused without a valid single-use answer
    // or token — the demo login page goes through this same check.
    if (mockCaptchaSettings.enabled && mockCaptchaSettings.provider !== 'off') {
      const b = body as { captcha_challenge_id?: string; captcha_answer?: string; captcha_token?: string } | undefined
      if (mockCaptchaSettings.provider === 'custom') {
        const ok = mockCaptchaChallenge !== null
          && b?.captcha_challenge_id === mockCaptchaChallenge.id
          && String(b?.captcha_answer ?? '').trim() === mockCaptchaChallenge.answer
        mockCaptchaChallenge = null
        if (!ok) throw new Error('captcha failed')
      } else {
        if (!b?.captcha_token) throw new Error('captcha required')
      }
    }
    return { status: 'ok', token: 'mock-token' }
  }
  // Defensive fallback: every path the pages call is covered above, but an
  // unknown path must never hand a page `undefined` for a list it maps over.
  // Return empty shapes for every list key instead of crashing the page.
  return {
    status: 'ok',
    rows: [], services: [], alerts: [], sources: [], templates: [],
    policies: [], devices: [], admins: [], logs: [], history: [], channels: [],
  }
}

/** The mock API: mockGetRaw's response with every demo-data
 * `X_fa`/`X_en` pair resolved to the current UI language (see the
 * demo-data language block above). Every caller — apiGet, getLiveMock,
 * tests — sees already-localized display strings, so no page has to
 * pick a variant. */
export function mockGet(path: string, body?: unknown): unknown {
  return localizeDemoData(mockGetRaw(path, body), currentMockLang())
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
    // Membership + fields come from the mock array — the write path
    // (manual/identifier creates, edits, suspend/unsuspend, deletes)
    // lands there. The live simulation only owns the growing
    // used_bytes, overlaid by id. The old merge returned the live
    // snapshot's members, so a delete showed "deleted" and then the
    // row came back on the next tick/refresh (and edits reverted too).
    const seeded = (mockGet('/services') as { services: ServiceItem[] }).services
    const liveById = new Map(state.services.map((live) => [live.id, live]))
    return {
      services: seeded.map((service) => {
        const live = liveById.get(service.id)
        return live
          ? { ...service, used_bytes: live.used_bytes }
          : { ...service, used_bytes: service.used_bytes ?? 0 }
      }),
    }
  }
  if (clean.includes('/reports/export')) return mockGet(path)
  if (clean.includes('/reports/top-consumers')) return { rows: topConsumersFor(state) }
  if (clean.includes('/reports/peak-analysis')) return peakFor(state)
  if (clean.includes('/reports')) return { rows: state.daily }
  return mockGet(path)
}
