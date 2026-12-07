import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { advanceLiveCanned, cannedGet, getLiveCanned, resetLiveCanned, resetCannedRound } from '../cannedData'
import type { ServiceItem } from '../domain'

/**
 * Tables fix round: the ServicesPage list is served by getLiveCanned(),
 * which used to return the live simulation's snapshot members — so a
 * service delete (and an edit) landed in the mock array, showed a
 * success notice, and then the row came back (or the edit reverted)
 * on the next live tick / refresh. Membership + fields must come from
 * the mock array; the simulation only owns the growing used_bytes.
 * Pure mock-level tests: the UI-test live stub reads cannedGet() directly
 * and never exercises this merge, so only getLiveCanned() can catch it.
 */
function liveServices(): ServiceItem[] {
  return (getLiveCanned('/services') as { services: ServiceItem[] }).services
}

describe('service writes survive the live simulation', () => {
  let snapshot: ServiceItem[] = []

  beforeEach(() => {
    resetCannedRound()
    resetLiveCanned()
    snapshot = (cannedGet('/services') as { services: ServiceItem[] }).services.map((s) => ({ ...s }))
  })

  afterEach(() => {
    // Fully restore the mock services array (membership + fields +
    // order) so a delete/edit in one test never leaks into the next.
    const current = (cannedGet('/services') as { services: ServiceItem[] }).services
    current.length = 0
    current.push(...snapshot.map((s) => ({ ...s })))
    resetLiveCanned()
  })

  it('a deleted seeded service stays deleted across live reads and ticks', () => {
    expect(liveServices().map((s) => s.id)).toContain(1)
    cannedGet('/services/1', { _method: 'DELETE' })
    expect(liveServices().map((s) => s.id)).not.toContain(1)
    advanceLiveCanned(() => 0.5)
    expect(liveServices().map((s) => s.id)).not.toContain(1)
    advanceLiveCanned(() => 0.5)
    expect(liveServices().map((s) => s.id)).not.toContain(1)
  })

  it('a manual service created then deleted never resurfaces', () => {
    cannedGet('/services', {
      package: 'DS-PROBE', monthly_quota_gb: 64, customer_name: 'Probe', origin: 'manual',
    })
    expect(liveServices().map((s) => s.public_id)).toContain('ADS-SRV-2026-000007')
    cannedGet('/services/7', { _method: 'DELETE' })
    expect(liveServices().map((s) => s.public_id)).not.toContain('ADS-SRV-2026-000007')
    advanceLiveCanned(() => 0.5)
    expect(liveServices().map((s) => s.public_id)).not.toContain('ADS-SRV-2026-000007')
  })

  it('an edited service keeps its new package in the live read', () => {
    cannedGet('/services/2', { package: 'DS-EDITED' })
    expect(liveServices().find((s) => s.id === 2)?.package).toBe('DS-EDITED')
    advanceLiveCanned(() => 0.5)
    expect(liveServices().find((s) => s.id === 2)?.package).toBe('DS-EDITED')
  })

  it('a suspended service keeps its new status in the live read', () => {
    cannedGet('/services/2/suspend', {})
    expect(liveServices().find((s) => s.id === 2)?.status).toBe('suspended')
    advanceLiveCanned(() => 0.5)
    expect(liveServices().find((s) => s.id === 2)?.status).toBe('suspended')
  })
})
