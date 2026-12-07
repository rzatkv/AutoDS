/**
 * Playwright probe for the actions-list tabs + device role dropdown
 * round (user, 2026-12-01).
 *
 * Run it against the built demo (the coordinator owns the rebuild),
 * from frontend/:
 *
 *   VITE_BASE=/AutoDS/ npx vite preview --port 4173 &
 *   npx playwright test e2e/device-actions-device-role.probe.spec.ts
 *
 * (The preview needs the same VITE_BASE the demo was built with, so
 * it serves under /AutoDS/; the spec's default base URL already
 * follows the preview's / -> /AutoDS/ redirect.)
 * playwright.config.ts pins workers: 1 — parallel Chromium tabs crash
 * under this VM's memory pressure. Do not raise it without re-running
 * the probe under load.
 *
 * The probe seeds the demo session in localStorage (the same keys the
 * Vitest harness uses: autods.token + autods.user) and drives the real
 * built demo in a browser. Base URL defaults to the local preview;
 * point PLAYWRIGHT_BASE_URL at https://rzatkv.github.io/AutoDS/ to
 * probe the live Pages demo instead.
 */
import { test, expect } from '@playwright/test'

const base = process.env.PLAYWRIGHT_BASE_URL ?? 'http://127.0.0.1:4173'

async function seedSession(page: import('@playwright/test').Page) {
  await page.addInitScript(() => {
    window.localStorage.setItem('autods.token', 'probe-token')
    window.localStorage.setItem(
      'autods.user',
      JSON.stringify({ username: 'demo', email: 'canned@autods.local', role: 'super_admin' }),
    )
  })
}

test.describe('actions list tabs (desktop)', () => {
  test.beforeEach(async ({ page }) => {
    await seedSession(page)
    await page.goto(base + '/#/device-actions')
    await page.evaluate(() => document.fonts.ready)
    await expect(page.getByTestId('device-actions-table')).toBeVisible()
  })

  test('two list tabs, one table at a time; search + filters work', async ({ page }) => {
    await expect(page.getByTestId('device-actions-tab-policies')).toContainText('4')
    await expect(page.getByTestId('device-actions-tab-templates')).toContainText('4')
    await expect(page.getByTestId('device-actions-table')).toBeVisible()
    await expect(page.getByTestId('device-actions-templates')).toHaveCount(0)

    await page.getByTestId('device-actions-tab-templates').click()
    await expect(page.getByTestId('device-actions-templates')).toBeVisible()
    await expect(page.getByTestId('device-actions-table')).toHaveCount(0)
    await expect(page.getByTestId('device-actions-templates')).toContainText('AUTODS-SUSPEND')

    await page.getByTestId('device-actions-search').fill('AUTODS-NOTIFY')
    await expect(page.getByTestId('device-actions-templates')).toContainText('AUTODS-NOTIFY')
    await expect(page.getByTestId('device-actions-templates')).not.toContainText('AUTODS-SUSPEND')
    await page.getByTestId('device-actions-search').fill('')

    await page.getByTestId('device-actions-filter-status').selectOption('inactive')
    await expect(page.getByTestId('device-actions-templates')).toContainText('AUTODS-NOTIFY')
    await expect(page.getByTestId('device-actions-templates')).not.toContainText('AUTODS-SUSPEND')
  })
})

test.describe('device role dropdown (desktop)', () => {
  test.beforeEach(async ({ page }) => {
    await seedSession(page)
    await page.goto(base + '/#/devices')
    await page.evaluate(() => document.fonts.ready)
    await expect(page.getByTestId('devices-table')).toBeVisible()
  })

  test('adding a firewall device stores its role', async ({ page }) => {
    await page.getByTestId('device-create').click()
    await expect(page.getByTestId('device-create-modal')).toBeVisible()
    const role = page.getByTestId('device-create-role')
    await expect(role).toHaveValue('router')
    await role.selectOption('firewall')
    await expect(role).toHaveValue('firewall')
    await page.getByTestId('device-create-hostname').fill('fw-probe-01')
    await page.getByTestId('device-create-address').fill('10.200.0.99')
    await page.getByTestId('device-create-submit').click()
    await expect(page.getByTestId('device-notice')).toContainText('دستگاه ایجاد شد')
    await expect(page.getByTestId('devices-table')).toContainText('fw-probe-01')
    const row = page.getByTestId('device-edit-7').locator('xpath=ancestor::tr')
    await expect(row).toContainText('firewall')
  })
})

test.describe('actions list tabs (mobile 412px)', () => {
  test.use({ viewport: { width: 412, height: 915 } })

  test('tabs and filters fit and work at phone width', async ({ page }) => {
    await seedSession(page)
    await page.goto(base + '/#/device-actions')
    await page.evaluate(() => document.fonts.ready)
    await expect(page.getByTestId('device-actions-tab-policies')).toBeVisible()
    await expect(page.getByTestId('device-actions-tab-templates')).toBeVisible()
    await page.getByTestId('device-actions-tab-templates').click()
    await expect(page.getByTestId('device-actions-templates')).toBeVisible()
    await expect(page.getByTestId('device-actions-table')).toHaveCount(0)
  })
})
