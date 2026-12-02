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

export async function apiGet<T>(path: string): Promise<ApiResponse<T>> {
  if (useMock()) {
    return { data: mockGet(path) as T, source: 'mock' }
  }
  const token = getToken()
  const response = await fetch(`${baseUrl()}${path}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  })
  if (!response.ok) {
    throw await errorFromResponse(response)
  }
  return { data: (await response.json()) as T, source: 'api' }
}

export async function apiPut<T>(path: string, body: unknown): Promise<ApiResponse<T>> {
  if (useMock()) {
    return { data: mockGet(path, body) as T, source: 'mock' }
  }
  const token = getToken()
  const response = await fetch(`${baseUrl()}${path}`, {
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
  const response = await fetch(`${baseUrl()}${path}`, {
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
  const response = await fetch(`${baseUrl()}${path}`, {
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
  const response = await fetch(`${baseUrl()}${path}`, {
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
