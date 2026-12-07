// Shared domain types + pure helpers.
//
// Used by the real UI in every build AND by the canned-data layer.
// No canned data lives here: this module ships in the server bundle.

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
   * (attached by the canned layer's /services handler, like the backend's
   * service_to_dict). */
  traffic_basis?: TrafficBasisResolved
  /** Remaining traffic in the current period (round 3, 2026-12-01):
   * purchased − used, never below zero — the same number the panel
   * popup and the WHMCS module show, from service_to_dict. */
  remaining_bytes?: number
  /** NfSen provenance (round 3, 2026-12-01, B2 fix): which NfSen
   * server the service's consumption was read from, via its device
   * (backend service_to_dict.nfsen_consumption). Absent in the canned
   * layer — the popup only shows the line when the backend provides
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

/** Used percent per service, derived from quota and used (single source). */
export function usedPercentOf(service: ServiceItem): number {
  if (!service.monthly_quota_bytes) return 0
  return Math.round(((service.used_bytes ?? 0) / service.monthly_quota_bytes) * 1000) / 10
}

export type CommandTemplate = {
  id: number; name: string; purpose: string; purpose_fa?: string; purpose_en?: string; version: number; status: string
  device_type: string; variables: string
  model: string; action: string; enabled: boolean; content: string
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
