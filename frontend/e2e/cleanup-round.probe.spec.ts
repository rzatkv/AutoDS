/**
 * Playwright probe — AutoDS cleanup round (2026-12-01).
 *
 * JOB 1 — 8 dead endpoints deleted (zero callers in FE / mock / PHP /
 * tests / backend-internal, no ApiDocs example): the queue views, the
 * command-execution detail, the notifications queue views and
 * GET /policies/resolve. Each must 404 on the live backend; the kept
 * neighbours (command-executions list, both retry endpoints, health,
 * social-config) must still resolve (not 404).
 *
 * JOB 2 — GitHub login removed (user: Google + Telegram only):
 * POST /auth/social/github must 404, the demo login page must show
 * ONLY Telegram + Google buttons (dark + light, desktop + 412/360px),
 * and GET /auth/social-config must not mention github.
 *
 * Run against a probe build from frontend/:
 *   VITE_BASE=/AutoDS/ VITE_DEMO_MODE=true npx vite build --outDir /tmp/autods-cleanup-probe/AutoDS
 *   python3 -m http.server 4173 --directory /tmp/autods-cleanup-probe &
 *   (Django dev server on 127.0.0.1:8000, dev DB)
 *   npx playwright test e2e/cleanup-round.probe.spec.ts
 *
 * playwright.config.ts pins workers: 1 — do not raise it.
 */
import { test, expect } from '@playwright/test'

const base = process.env.PLAYWRIGHT_BASE_URL ?? 'http://127.0.0.1:4173'
const api = process.env.PLAYWRIGHT_API_URL ?? 'http://127.0.0.1:8000'

const DELETED: [string, string][] = [
  ['POST', '/api/v1/auth/social/github'],
  ['GET', '/api/v1/command-executions/1'],
  ['GET', '/api/v1/command-queue'],
  ['POST', '/api/v1/command-queue/dispatch'],
  ['GET', '/api/v1/command-queue/1'],
  ['GET', '/api/v1/notifications/queue'],
  ['POST', '/api/v1/notifications/queue/dispatch'],
  ['POST', '/api/v1/notifications/queue/1/fail'],
  ['GET', '/api/v1/policies/resolve'],
]

test.describe('cleanup — deleted endpoints 404 on the live backend', () => {
  for (const [method, path] of DELETED) {
    test(`${method} ${path} → 404`, async ({ request }) => {
      const res = await request.fetch(api + path, {
        method,
        data: method === 'POST' ? { code: 'x', redirect_uri: 'https://example/' } : undefined,
      })
      expect(res.status()).toBe(404)
    })
  }

  test('kept neighbours still resolve (not 404)', async ({ request }) => {
    // Route exists but needs auth → 401/403, never 404.
    for (const [method, path] of [
      ['GET', '/api/v1/command-executions'],
      ['POST', '/api/v1/command-queue/1/retry'],
      ['POST', '/api/v1/notifications/queue/1/retry'],
      ['GET', '/api/v1/auth/social-config'],
    ] as const) {
      const res = await request.fetch(api + path, { method })
      expect([200, 401, 403]).toContain(res.status())
      expect(res.status()).not.toBe(404)
    }
    const health = await request.get(api + '/api/v1/health')
    expect(health.status()).toBe(200)
    const cfg = await request.get(api + '/api/v1/auth/social-config')
    expect(cfg.status()).toBe(200)
    expect(JSON.stringify(await cfg.json())).not.toContain('github')
  })
})

test.describe('cleanup — login page shows only Telegram + Google', () => {
  test('demo login, dark theme (default)', async ({ page }) => {
    await page.goto(base + '/AutoDS/#/login')
    await expect(page.getByTestId('login-page')).toBeVisible()
    await expect(page.getByTestId('login-social-telegram')).toBeVisible()
    await expect(page.getByTestId('login-social-google')).toBeVisible()
    await expect(page.getByTestId('login-social-github')).toHaveCount(0)
  })

  test('demo login, light theme', async ({ page }) => {
    await page.addInitScript(() => {
      window.localStorage.setItem('autods.theme.mode', 'light')
    })
    await page.goto(base + '/AutoDS/#/login')
    await expect(page.getByTestId('login-page')).toBeVisible()
    await expect(page.getByTestId('login-social-telegram')).toBeVisible()
    await expect(page.getByTestId('login-social-google')).toBeVisible()
    await expect(page.getByTestId('login-social-github')).toHaveCount(0)
  })

  test('demo login, 412px wide', async ({ page }) => {
    await page.setViewportSize({ width: 412, height: 915 })
    await page.goto(base + '/AutoDS/#/login')
    await expect(page.getByTestId('login-page')).toBeVisible()
    await expect(page.getByTestId('login-social-telegram')).toBeVisible()
    await expect(page.getByTestId('login-social-google')).toBeVisible()
    await expect(page.getByTestId('login-social-github')).toHaveCount(0)
  })

  test('demo login, 360px wide', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 800 })
    await page.goto(base + '/AutoDS/#/login')
    await expect(page.getByTestId('login-page')).toBeVisible()
    await expect(page.getByTestId('login-social-telegram')).toBeVisible()
    await expect(page.getByTestId('login-social-google')).toBeVisible()
    await expect(page.getByTestId('login-social-github')).toHaveCount(0)
  })
})
