import { mockGet } from './mockData'

export type ApiResponse<T> = { data: T; source: 'mock' | 'api' }

const TOKEN_KEY = 'autods.token'

export function setToken(token: string) {
  window.localStorage.setItem(TOKEN_KEY, token)
}
export function getToken(): string | null {
  return window.localStorage.getItem(TOKEN_KEY)
}
export function clearToken() {
  window.localStorage.removeItem(TOKEN_KEY)
}

const baseUrl = (): string =>
  (import.meta.env.VITE_API_BASE_URL as string | undefined) || '/api/v1'

/** Cap on the Retry-After wait before a throttled request is retried
 * once: the live 429s report ~5s, so 10s covers the transient case
 * without stalling a poll for a full window. A longer wait is left to
 * the next poll tick (useLiveData retries every 30s). */
const MAX_RATE_LIMIT_RETRY_WAIT_MS = 10_000

/** One retry after a DRF throttle 429. The 429 carries a Retry-After
 * (seconds) header; a throttled request never reached the view (DRF
 * checks throttles before the handler), so retrying is side-effect
 * free for every method, including POST/PUT/DELETE. Only a 429 WITH a
 * Retry-After header is retried — other 429s (e.g. the login IP ban,
 * which has no Retry-After) are returned as-is. */
async function fetchWithRateLimitRetry(
  input: string,
  init?: RequestInit,
): Promise<Response> {
  const response = await fetch(input, init)
  if (response.status !== 429) return response
  const retryAfter = response.headers?.get?.('Retry-After')
  const seconds = retryAfter === null || retryAfter === undefined
    ? Number.NaN
    : Number.parseInt(retryAfter, 10)
  if (!Number.isFinite(seconds) || seconds < 0) return response
  const waitMs = Math.min(seconds * 1000, MAX_RATE_LIMIT_RETRY_WAIT_MS)
  await new Promise((resolve) => setTimeout(resolve, waitMs))
  return fetch(input, init)
}

/** Non-OK response → Error carrying the backend's own detail, so a
 * 400 like {"detail": "forbidden keyword in template body: reload"}
 * reaches the UI naming the flagged keyword instead of a bare
 * "API 400". Falls back to the status when no detail is readable. */
async function errorFromResponse(response: Response): Promise<Error> {
  let detail = ''
  try {
    const text = await response.text()
    if (text) {
      try {
        const parsed = JSON.parse(text) as Record<string, unknown>
        const value = parsed.detail ?? parsed.message ?? parsed.error
        if (typeof value === 'string') detail = value
      } catch {
        detail = text
      }
    }
  } catch {
    // Unreadable body — the status alone is the error.
  }
  return new Error(detail ? `API ${response.status}: ${detail}` : `API ${response.status}`)
}

const useMock = (): boolean =>
  (import.meta.env.VITE_USE_MOCK as string | undefined) !== 'false'

/** Public read of the mock-mode flag (theme.ts server sync, etc.):
 * in mock mode there is no real backend to sync with. */
export function isMockMode(): boolean {
  return useMock()
}

/** In-flight GET dedupe: several live hooks mount the same path at the
 * same instant (Layout + page both fetch /auth/me; the dashboard
 * header, bell and widgets all fetch /services and /usage/alerts;
 * theme + weather both fetch /users/me/preferences at boot), and their
 * 30s timers stay in phase, so without this every poll cycle fires the
 * same GET 2-3 times. Concurrent apiGet calls for one URL share a
 * single network request (and its single 429 retry); the entry is
 * dropped as soon as the request settles. GETs only — writes are never
 * shared. */
const inflightGets = new Map<string, Promise<ApiResponse<unknown>>>()

export async function apiGet<T>(path: string): Promise<ApiResponse<T>> {
  if (useMock()) {
    return { data: mockGet(path) as T, source: 'mock' }
  }
  const url = `${baseUrl()}${path}`
  const existing = inflightGets.get(url)
  if (existing) return existing as Promise<ApiResponse<T>>
  const pending = (async (): Promise<ApiResponse<T>> => {
    const token = getToken()
    const response = await fetchWithRateLimitRetry(url, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    })
    if (!response.ok) {
      throw await errorFromResponse(response)
    }
    return { data: (await response.json()) as T, source: 'api' }
  })()
  inflightGets.set(url, pending as Promise<ApiResponse<unknown>>)
  const cleanup = () => {
    if (inflightGets.get(url) === pending) inflightGets.delete(url)
  }
  // The entry is dropped on settle — and, as a safety net, 30s after
  // it was created even if the request is still hanging: without this,
  // one hung GET would wedge the path forever, since every later poll
  // would keep sharing the hung promise instead of firing fresh.
  const evictTimer = setTimeout(cleanup, 30_000)
  const settle = () => {
    clearTimeout(evictTimer)
    cleanup()
  }
  pending.then(settle, settle)
  return pending
}

export async function apiPut<T>(path: string, body: unknown): Promise<ApiResponse<T>> {
  if (useMock()) {
    return { data: mockGet(path, body) as T, source: 'mock' }
  }
  const token = getToken()
  const response = await fetchWithRateLimitRetry(`${baseUrl()}${path}`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  })
  if (!response.ok) {
    throw await errorFromResponse(response)
  }
  return { data: (await response.json()) as T, source: 'api' }
}

export async function apiPatch<T>(path: string, body: unknown): Promise<ApiResponse<T>> {
  if (useMock()) {
    return { data: mockGet(path, body) as T, source: 'mock' }
  }
  const token = getToken()
  const response = await fetchWithRateLimitRetry(`${baseUrl()}${path}`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  })
  if (!response.ok) {
    throw await errorFromResponse(response)
  }
  return { data: (await response.json()) as T, source: 'api' }
}

export async function apiDelete<T>(path: string): Promise<ApiResponse<T>> {
  if (useMock()) {
    return { data: mockGet(path, { _method: 'DELETE' }) as T, source: 'mock' }
  }
  const token = getToken()
  const response = await fetchWithRateLimitRetry(`${baseUrl()}${path}`, {
    method: 'DELETE',
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  })
  if (!response.ok) {
    throw await errorFromResponse(response)
  }
  return { data: (await response.json()) as T, source: 'api' }
}

export async function apiPost<T>(path: string, body: unknown): Promise<ApiResponse<T>> {
  if (useMock()) {
    return { data: mockGet(path, body) as T, source: 'mock' }
  }
  const token = getToken()
  const response = await fetchWithRateLimitRetry(`${baseUrl()}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  })
  if (!response.ok) {
    throw await errorFromResponse(response)
  }
  return { data: (await response.json()) as T, source: 'api' }
}
