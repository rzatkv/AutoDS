import { isCannedDataMode } from './config'

export { isCannedDataMode }

export type ApiResponse<T> = { data: T; source: 'canned' | 'api' }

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

/** Dead session (black-page follow-up, user 2026-12-08): a 401 means the
 * stored token is expired or revoked. The app used to leave the user
 * staring at every page's error banner with no way back to login — the
 * "after a while the page goes black" report. Clear the token and tell
 * the AppProvider to sign out, which routes to the login page. Skipped
 * on the login / reset-password pages themselves, where a 401 is just
 * a wrong password (or a bad reset token) and the error is shown inline.
 * Never fires in canned-data mode (no network call is made there). */
function handleSessionExpired(response: Response): void {
  if (response.status !== 401) return
  const hash = window.location.hash
  if (hash.startsWith('#/login') || hash.startsWith('#/reset-password')) return
  clearToken()
  window.dispatchEvent(new Event('autods-session-expired'))
}

/** Canned-data read: the canned layer is loaded with a dynamic import
 * gated on the build-time flag, so the server build
 * (VITE_CANNED_DATA=false) never bundles it. The import is cached by
 * the bundler after the first load. */
async function cannedGet(path: string, body?: unknown): Promise<unknown> {
  // Build-time gate (NOT isCannedDataMode()): the bundler replaces
  // import.meta.env.VITE_CANNED_DATA with the literal at build time, so
  // in the server build this throw is unconditional and the import below
  // is dead code — the canned chunk is dropped entirely. A call through
  // isCannedDataMode() cannot be folded (opaque cross-module call), so
  // the inline env check is required at every import() site.
  if (import.meta.env.VITE_CANNED_DATA === 'false') {
    throw new Error('canned data is disabled in this build')
  }
  const { cannedGet: get } = await import('./cannedData')
  return get(path, body)
}

const useCanned = (): boolean => isCannedDataMode()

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
  if (useCanned()) {
    return { data: (await cannedGet(path)) as T, source: 'canned' }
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
      handleSessionExpired(response)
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
  if (useCanned()) {
    return { data: (await cannedGet(path, body)) as T, source: 'canned' }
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
    handleSessionExpired(response)
    throw await errorFromResponse(response)
  }
  return { data: (await response.json()) as T, source: 'api' }
}

export async function apiPatch<T>(path: string, body: unknown): Promise<ApiResponse<T>> {
  if (useCanned()) {
    return { data: (await cannedGet(path, body)) as T, source: 'canned' }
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
    handleSessionExpired(response)
    throw await errorFromResponse(response)
  }
  return { data: (await response.json()) as T, source: 'api' }
}

export async function apiDelete<T>(path: string): Promise<ApiResponse<T>> {
  if (useCanned()) {
    return { data: (await cannedGet(path, { _method: 'DELETE' })) as T, source: 'canned' }
  }
  const token = getToken()
  const response = await fetchWithRateLimitRetry(`${baseUrl()}${path}`, {
    method: 'DELETE',
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  })
  if (!response.ok) {
    handleSessionExpired(response)
    throw await errorFromResponse(response)
  }
  return { data: (await response.json()) as T, source: 'api' }
}

export async function apiPost<T>(path: string, body: unknown): Promise<ApiResponse<T>> {
  if (useCanned()) {
    return { data: (await cannedGet(path, body)) as T, source: 'canned' }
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
    handleSessionExpired(response)
    throw await errorFromResponse(response)
  }
  return { data: (await response.json()) as T, source: 'api' }
}
