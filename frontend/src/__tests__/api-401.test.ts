import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { apiGet, getToken, setToken } from '../api'

// Dead-session handling (black-page follow-up, user 2026-12-08): a 401
// means the stored token is expired or revoked. api.ts clears the token
// and fires `autods-session-expired` (the AppProvider signs out and
// routes to login). Skipped on the login / reset-password pages, where
// a 401 is just a wrong password shown inline.
function fetchWith(status: number, detail: string) {
  return vi.fn(async () => ({
    ok: false,
    status,
    headers: { get: () => null },
    text: async () => JSON.stringify({ detail }),
  }))
}

describe('api 401 → session expired', () => {
  beforeEach(() => {
    vi.stubEnv('VITE_CANNED_DATA', 'false')
    window.localStorage.clear()
    window.location.hash = '#/services'
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it('clears the token and fires autods-session-expired', async () => {
    setToken('dead-token')
    const onExpired = vi.fn()
    window.addEventListener('autods-session-expired', onExpired)
    try {
      vi.stubGlobal('fetch', fetchWith(401, 'authentication required'))
      await expect(apiGet('/admins')).rejects.toThrow('API 401')
      expect(getToken()).toBeNull()
      expect(onExpired).toHaveBeenCalledTimes(1)
    } finally {
      window.removeEventListener('autods-session-expired', onExpired)
    }
  })

  it('does not fire on the login page (wrong password is shown inline)', async () => {
    window.location.hash = '#/login'
    const onExpired = vi.fn()
    window.addEventListener('autods-session-expired', onExpired)
    try {
      vi.stubGlobal('fetch', fetchWith(401, 'authentication required'))
      await expect(apiGet('/auth/me')).rejects.toThrow('API 401')
      expect(onExpired).not.toHaveBeenCalled()
    } finally {
      window.removeEventListener('autods-session-expired', onExpired)
    }
  })

  it('does not fire for non-401 errors', async () => {
    setToken('live-token')
    const onExpired = vi.fn()
    window.addEventListener('autods-session-expired', onExpired)
    try {
      vi.stubGlobal('fetch', fetchWith(500, 'boom'))
      await expect(apiGet('/admins')).rejects.toThrow('API 500')
      expect(getToken()).toBe('live-token')
      expect(onExpired).not.toHaveBeenCalled()
    } finally {
      window.removeEventListener('autods-session-expired', onExpired)
    }
  })
})
