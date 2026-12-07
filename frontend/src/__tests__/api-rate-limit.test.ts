import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { apiGet, apiPost } from '../api'

/** Rate-limit behaviour of the API layer (live 429s, user 2026-12-07):
 *  - concurrent GETs for one URL share a single network request
 *    (the admins page mounts /auth/me twice, the dashboard mounts
 *    /services and /usage/alerts 2-3 times each);
 *  - a DRF throttle 429 (Retry-After header) is retried once after the
 *    advertised wait — a throttled request never reached the view, so
 *    retrying is side-effect free for every method;
 *  - a 429 WITHOUT Retry-After (e.g. the login IP ban) is NOT retried. */

function ok<T>(data: T) {
  return { ok: true, status: 200, json: async () => data }
}

function rateLimited(retryAfter: string | null, detail?: string) {
  return {
    ok: false,
    status: 429,
    headers: { get: (name: string) => (name === 'Retry-After' ? retryAfter : null) },
    text: async () =>
      JSON.stringify({
        detail: detail ?? 'Request was throttled. Expected available in 5 seconds.',
      }),
  }
}

describe('apiGet in-flight dedupe', () => {
  beforeEach(() => {
    vi.stubEnv('VITE_CANNED_DATA', 'false')
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  it('shares one network request between concurrent GETs for the same path', async () => {
    const fetchMock = vi.fn(async () => ok({ roles: ['super_admin'], permissions: [] }))
    vi.stubGlobal('fetch', fetchMock as unknown as typeof fetch)
    const [first, second] = await Promise.all([
      apiGet<{ roles: string[] }>('/auth/me'),
      apiGet<{ roles: string[] }>('/auth/me'),
    ])
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(first.data).toEqual(second.data)
    expect(first.data.roles).toEqual(['super_admin'])
  })

  it('fetches again once the first request has settled', async () => {
    const fetchMock = vi.fn(async () => ok({ admins: [] }))
    vi.stubGlobal('fetch', fetchMock as unknown as typeof fetch)
    await apiGet<{ admins: unknown[] }>('/admins')
    await apiGet<{ admins: unknown[] }>('/admins')
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('does not share requests for different paths', async () => {
    const fetchMock = vi.fn(async () => ok({}))
    vi.stubGlobal('fetch', fetchMock as unknown as typeof fetch)
    await Promise.all([apiGet('/admins'), apiGet('/roles')])
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })
})

describe('api 429 retry-after', () => {
  beforeEach(() => {
    vi.stubEnv('VITE_CANNED_DATA', 'false')
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    vi.useRealTimers()
  })

  it('retries once after Retry-After and resolves when the retry succeeds', async () => {
    const fetchMock = vi.fn(async () => {
      if (fetchMock.mock.calls.length === 1) return rateLimited('0')
      return ok({ admins: [{ id: 1 }] })
    })
    vi.stubGlobal('fetch', fetchMock as unknown as typeof fetch)
    const result = await apiGet<{ admins: Array<{ id: number }> }>('/admins')
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(result.data.admins).toEqual([{ id: 1 }])
  })

  it('retries only once: a second 429 rejects with the throttle detail', async () => {
    const fetchMock = vi.fn(async () => rateLimited('0'))
    vi.stubGlobal('fetch', fetchMock as unknown as typeof fetch)
    await expect(apiGet('/admins')).rejects.toThrow(
      'API 429: Request was throttled. Expected available in 5 seconds.',
    )
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('does not retry a 429 without a Retry-After header', async () => {
    const fetchMock = vi.fn(async () => rateLimited(null, 'IP banned'))
    vi.stubGlobal('fetch', fetchMock as unknown as typeof fetch)
    await expect(apiGet('/admins')).rejects.toThrow('API 429: IP banned')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('retries a throttled POST too (a 429 never reached the view)', async () => {
    const fetchMock = vi.fn(async () => {
      if (fetchMock.mock.calls.length === 1) return rateLimited('0')
      return ok({ id: 7 })
    })
    vi.stubGlobal('fetch', fetchMock as unknown as typeof fetch)
    const result = await apiPost<{ id: number }>('/admins/create', { username: 'x' })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(result.data.id).toBe(7)
  })

  it('shares the single retry between concurrent GETs for the same path', async () => {
    const fetchMock = vi.fn(async () => {
      if (fetchMock.mock.calls.length === 1) return rateLimited('0')
      return ok({ roles: [] })
    })
    vi.stubGlobal('fetch', fetchMock as unknown as typeof fetch)
    const [first, second] = await Promise.all([
      apiGet<{ roles: unknown[] }>('/auth/me'),
      apiGet<{ roles: unknown[] }>('/auth/me'),
    ])
    // One throttled request + one shared retry, not two retries.
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(first.data).toEqual(second.data)
  })

  it('caps the Retry-After wait at 10s', async () => {
    vi.useFakeTimers()
    const fetchMock = vi.fn(async () => {
      if (fetchMock.mock.calls.length === 1) return rateLimited('120')
      return ok({ ok: true })
    })
    vi.stubGlobal('fetch', fetchMock as unknown as typeof fetch)
    const promise = apiGet<{ ok: boolean }>('/admins')
    // 9.999s in: the 120s wait is capped at 10s, so no retry yet.
    await vi.advanceTimersByTimeAsync(9999)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    const result = await promise
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(result.data.ok).toBe(true)
  })
})
