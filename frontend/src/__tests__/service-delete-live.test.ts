import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { advanceLiveMock, getLiveMock, resetLiveMock } from '../live/liveMock'
import { mockGet, resetMockRound, type ServiceItem } from '../mockData'

/**
 * Tables fix round: the ServicesPage list is served by getLiveMock(),
 * which used to return the live simulation's snapshot members — so a
 * service delete (and an edit) landed in the mock array, showed a
 * success notice, and then the row came back (or the edit reverted)
 * on the next live tick / refresh. Membership + fields must come from
 * the mock array; the simulation only owns the growing used_bytes.
 * Pure mock-level tests: the UI-test live stub reads mockGet() directly
 * and never exercises this merge, so only getLiveMock() can catch it.
 */
function liveServices(): ServiceItem[] {
  return (getLiveMock('/services') as { services: ServiceItem[] }).services
}

describe('service writes survive the live simulation', () => {
  let snapshot: ServiceItem[] = []

  beforeEach(() => {
    resetMockRound()
    resetLiveMock()
    snapshot = (mockGet('/services') as { services: ServiceItem[] }).services.map((s) => ({ ...s }))
  })

  afterEach(() => {
    // Fully restore the mock services array (membership + fields +
    // order) so a delete/edit in one test never leaks into the next.
    const current = (mockGet('/services') as { services: ServiceItem[] }).services
    current.length = 0
    current.push(...snapshot.map((s) => ({ ...s })))
    resetLiveMock()
  })

  it('a deleted seeded service stays deleted across live reads and ticks', () => {
    expect(liveServices().map((s) => s.id)).toContain(1)
    mockGet('/services/1', { _method: 'DELETE' })
    expect(liveServices().map((s) => s.id)).not.toContain(1)
    advanceLiveMock(() => 0.5)
    expect(liveServices().map((s) => s.id)).not.toContain(1)
    advanceLiveMock(() => 0.5)
    expect(liveServices().map((s) => s.id)).not.toContain(1)
  })

  it('a manual service created then deleted never resurfaces', () => {
    mockGet('/services', {
      package: 'DS-PROBE', monthly_quota_gb: 64, customer_name: 'Probe', origin: 'manual',
    })
    expect(liveServices().map((s) => s.public_id)).toContain('ADS-SRV-2026-000007')
    mockGet('/services/7', { _method: 'DELETE' })
    expect(liveServices().map((s) => s.public_id)).not.toContain('ADS-SRV-2026-000007')
    advanceLiveMock(() => 0.5)
    expect(liveServices().map((s) => s.public_id)).not.toContain('ADS-SRV-2026-000007')
  })

  it('an edited service keeps its new package in the live read', () => {
    mockGet('/services/2', { package: 'DS-EDITED' })
    expect(liveServices().find((s) => s.id === 2)?.package).toBe('DS-EDITED')
    advanceLiveMock(() => 0.5)
    expect(liveServices().find((s) => s.id === 2)?.package).toBe('DS-EDITED')
  })

  it('a suspended service keeps its new status in the live read', () => {
    mockGet('/services/2/suspend', {})
    expect(liveServices().find((s) => s.id === 2)?.status).toBe('suspended')
    advanceLiveMock(() => 0.5)
    expect(liveServices().find((s) => s.id === 2)?.status).toBe('suspended')
  })
})
