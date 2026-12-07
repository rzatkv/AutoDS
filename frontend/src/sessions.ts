import { apiDelete, apiGet, apiPost } from './api'
import { parseUserAgent } from './utils/parseUserAgent'

/**
 * Active sessions (round 18) — the API contract the backend worker
 * implements in parallel; this module is the single client for both
 * screens (own sessions in Profile, all users' sessions in the admin
 * page). NO price/amount anywhere in this feature.
 *
 * GET /api/v1/auth/sessions → own sessions
 * DELETE /api/v1/auth/sessions/<id> → terminate one own session
 * POST /api/v1/auth/sessions/terminate-others → terminate all other
 *   own sessions
 * GET /api/v1/auth/sessions/admin?user=<search> → all users' sessions
 * DELETE /api/v1/auth/sessions/admin/<id> → admin terminates any session
 * POST /api/v1/auth/sessions/admin/terminate-user {"user_id"} → admin
 *   terminates all sessions of a user
 */

export type AuthSession = {
  id: string | number
  device?: string
  platform?: string
  browser?: string
  ip?: string
  location?: string | null
  login_at?: string
  last_active_at?: string
  is_current?: boolean
  /** Not in the contract; only used as a fallback for the device
   * label when `device` is missing (see sessionDeviceLabel). */
  user_agent?: string
}

export type AdminSession = AuthSession & {
  user: { id: number; username: string }
}

/**
 * Display label for a session row. The contract's `device` ("Windows
 * • Chrome") wins; without it, platform + browser are joined the same
 * way; a bare `user_agent` is parsed locally as a last resort. Never
 * invents a location or an IP — those show only when the backend sent
 * them.
 */
export function sessionDeviceLabel(session: AuthSession): string {
  const device = (session.device ?? '').trim()
  if (device) return device
  const platform = (session.platform ?? '').trim()
  const browser = (session.browser ?? '').trim()
  if (platform || browser) return `${platform || '—'} • ${browser || '—'}`
  if (session.user_agent) return parseUserAgent(session.user_agent).deviceLabel
  return '—'
}

/**
 * The contract shows the list as a bare array; the canned layer returns
 * the codebase's named-list shape {sessions: [...]}, and a real
 * backend may return the paginated envelope {data: [...]} — accept all
 * three so the screens never crash on the shape.
 */
export function normalizeSessionList(data: unknown): AuthSession[] {
  if (Array.isArray(data)) return data as AuthSession[]
  if (data && typeof data === 'object') {
    const rec = data as Record<string, unknown>
    if (Array.isArray(rec.sessions)) return rec.sessions as AuthSession[]
    if (Array.isArray(rec.data)) return rec.data as AuthSession[]
  }
  return []
}

export async function fetchOwnSessions(): Promise<AuthSession[]> {
  const result = await apiGet<unknown>('/auth/sessions')
  return normalizeSessionList(result.data)
}

export async function terminateSession(id: string | number): Promise<void> {
  await apiDelete(`/auth/sessions/${id}`)
}

export async function terminateOtherSessions(): Promise<void> {
  await apiPost('/auth/sessions/terminate-others', {})
}

export async function fetchAdminSessions(user?: string): Promise<AdminSession[]> {
  const query = user?.trim() ? `?user=${encodeURIComponent(user.trim())}` : ''
  const result = await apiGet<unknown>(`/auth/sessions/admin${query}`)
  return normalizeSessionList(result.data) as AdminSession[]
}

export async function adminTerminateSession(id: string | number): Promise<void> {
  await apiDelete(`/auth/sessions/admin/${id}`)
}

export async function adminTerminateUserSessions(userId: number): Promise<void> {
  await apiPost('/auth/sessions/admin/terminate-user', { user_id: userId })
}
