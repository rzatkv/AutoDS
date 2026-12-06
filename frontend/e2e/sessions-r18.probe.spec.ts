/**
 * Playwright probe — AutoDS round 18: Telegram-style active sessions.
 *
 * User side (Profile → «نشست‌های فعال») and admin side
 * (#/admin-sessions), against the demo build served locally:
 *
 *   VITE_BASE=/AutoDS/ VITE_DEMO_MODE=true npm run build
 *   npx vite preview --port 4173
 *   PLAYWRIGHT_BASE_URL=http://localhost:4173/AutoDS npx playwright test e2e/sessions-r18.probe.spec.ts
 *
 * Demo mode auto-seeds the session lists in the mock; the demo user is
 * super_admin, so the non-admin gate is covered by Vitest instead
 * (the mock's /auth/me is fixed super_admin in the demo build).
 */
import { test, expect } from '@playwright/test'
import type { Page } from '@playwright/test'

const base = process.env.PLAYWRIGHT_BASE_URL ?? 'http://127.0.0.1:4173'

async function seedSession(page: Page, theme: 'dark' | 'light' = 'dark') {
  await page.addInitScript((mode) => {
    window.localStorage.setItem('autods.token', 'probe-token')
    window.localStorage.setItem(
      'autods.user',
      JSON.stringify({ username: 'demo', email: 'demo@autods.local', role: 'super_admin' }),
    )
    window.localStorage.setItem('autods.lang', 'fa')
    window.localStorage.setItem('autods.theme.mode', mode)
  }, theme)
}

async function openProfile(page: Page) {
  await page.goto(base + '/#/profile')
  await expect(page.getByTestId('active-sessions-list')).toBeVisible()
}

test.describe('round 18: own sessions (Profile)', () => {
  test('1919px dark: seeded list, current marked, location-less row shows IP only', async ({ page }) => {
    await page.setViewportSize({ width: 1919, height: 1080 })
    await seedSession(page, 'dark')
    await openProfile(page)
    await expect(page.getByTestId('active-session-row')).toHaveCount(4)
    await expect(page.getByTestId('active-sessions-list')).toContainText('این دستگاه')
    await expect(page.getByTestId('active-sessions-list')).toContainText('Windows • Chrome')
    await expect(page.getByTestId('active-sessions-list')).toContainText('Android • Chrome')
    await expect(page.getByTestId('active-sessions-list')).toContainText('macOS • Safari')
    await expect(page.getByTestId('active-sessions-list')).toContainText('Linux • Firefox')
    // The macOS session has location: null — IP only, no city name.
    const macRow = page.getByTestId('active-session-row').filter({ hasText: 'macOS • Safari' })
    await expect(macRow).toContainText('91.98.77.10')
    await expect(macRow).not.toContainText('تهران')
    await expect(macRow).not.toContainText('اصفهان')
    // No horizontal overflow at desktop width.
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  })

  test('1919px light: terminate-one removes the row', async ({ page }) => {
    await page.setViewportSize({ width: 1919, height: 1080 })
    await seedSession(page, 'light')
    await openProfile(page)
    await page.getByTestId('session-terminate-sess-android').click()
    await expect(page.getByTestId('confirm-dialog')).toBeVisible()
    await page.getByTestId('confirm-dialog-confirm').click()
    await expect(page.getByTestId('active-sessions-notice')).toContainText('نشست پایان یافت')
    await expect(page.getByTestId('active-session-row')).toHaveCount(3)
    await expect(page.getByTestId('active-sessions-list')).not.toContainText('Android • Chrome')
  })

  test('1919px dark: terminate-others leaves only the current session', async ({ page }) => {
    await page.setViewportSize({ width: 1919, height: 1080 })
    await seedSession(page, 'dark')
    await openProfile(page)
    await page.getByTestId('sessions-terminate-others').click()
    await expect(page.getByTestId('confirm-dialog')).toBeVisible()
    await page.getByTestId('confirm-dialog-confirm').click()
    await expect(page.getByTestId('active-sessions-notice')).toContainText('همه‌ی نشست‌های دیگر پایان یافتند')
    await expect(page.getByTestId('active-session-row')).toHaveCount(1)
    await expect(page.getByTestId('active-sessions-list')).toContainText('این دستگاه')
    await expect(page.getByTestId('sessions-terminate-others')).toHaveCount(0)
  })

  test('360px light: section renders, no overflow, terminate works', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 800 })
    await seedSession(page, 'light')
    await openProfile(page)
    await expect(page.getByTestId('active-session-row')).toHaveCount(4)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    await page.getByTestId('session-terminate-sess-linux').click()
    await expect(page.getByTestId('confirm-dialog')).toBeVisible()
    await page.getByTestId('confirm-dialog-confirm').click()
    await expect(page.getByTestId('active-session-row')).toHaveCount(3)
  })

  test('terminating the current session logs out to the login page', async ({ page }) => {
    await page.setViewportSize({ width: 1919, height: 1080 })
    await seedSession(page, 'dark')
    await openProfile(page)
    await page.getByTestId('session-terminate-sess-current').click()
    await expect(page.getByTestId('confirm-dialog')).toBeVisible()
    await expect(page.getByTestId('confirm-dialog')).toContainText('از حساب خارج می‌شوید')
    await page.getByTestId('confirm-dialog-confirm').click()
    await expect(page.getByTestId('login-page')).toBeVisible()
    expect(await page.evaluate(() => window.localStorage.getItem('autods.token'))).toBeNull()
  })
})

test.describe('round 18: admin sessions page', () => {
  async function openAdminSessions(page: Page, theme: 'dark' | 'light' = 'dark') {
    await seedSession(page, theme)
    await page.goto(base + '/#/admin-sessions')
    await expect(page.getByTestId('admin-sessions-table')).toBeVisible()
  }

  test('1919px dark: all users listed, search filters, admin terminate works', async ({ page }) => {
    await page.setViewportSize({ width: 1919, height: 1080 })
    await openAdminSessions(page, 'dark')
    await expect(page.getByTestId('admin-session-row')).toHaveCount(6)
    await expect(page.getByTestId('admin-sessions-table')).toContainText('ops')
    await expect(page.getByTestId('admin-sessions-table')).toContainText('auditor')
    await page.getByTestId('admin-sessions-search').fill('ops')
    await expect(page.getByTestId('admin-session-row')).toHaveCount(2)
    await page.getByTestId('admin-sessions-search').fill('')
    await expect(page.getByTestId('admin-session-row')).toHaveCount(6)
    // Terminate one session.
    await page.getByTestId('admin-session-terminate-sess-viewer-1').click()
    await expect(page.getByTestId('confirm-dialog')).toBeVisible()
    await page.getByTestId('confirm-dialog-confirm').click()
    await expect(page.getByTestId('admin-sessions-notice')).toContainText('نشست پایان یافت')
    await expect(page.getByTestId('admin-session-row')).toHaveCount(5)
    // Terminate all sessions of one user.
    await page.getByTestId('admin-session-terminate-user-sess-ops-1').click()
    await expect(page.getByTestId('confirm-dialog')).toBeVisible()
    await page.getByTestId('confirm-dialog-confirm').click()
    await expect(page.getByTestId('admin-sessions-notice')).toContainText('همه‌ی نشست‌های کاربر پایان یافتند')
    await expect(page.getByTestId('admin-session-row')).toHaveCount(3)
    await expect(page.getByTestId('admin-sessions-table')).not.toContainText('ops')
  })

  test('360px light: table renders without page overflow', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 800 })
    await openAdminSessions(page, 'light')
    await expect(page.getByTestId('admin-session-row')).toHaveCount(6)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  })

  test('886px portrait dark: admin page + nav link visible', async ({ page }) => {
    await page.setViewportSize({ width: 886, height: 1200 })
    await openAdminSessions(page, 'dark')
    await expect(page.getByTestId('admin-session-row')).toHaveCount(6)
    // The management group must expose the nav link for the admin.
    await page.getByTestId('nav-admin-sessions').scrollIntoViewIfNeeded()
    await expect(page.getByTestId('nav-admin-sessions')).toContainText('نشست‌های کاربران')
  })
})
