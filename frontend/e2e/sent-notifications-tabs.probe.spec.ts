/**
 * Playwright probe for the sent-notifications tabs + service-create
 * dropdowns round (user, 2026-12-01).
 *
 * Run it against the built demo (the coordinator owns the rebuild),
 * from frontend/:
 *
 *   VITE_BASE=/AutoDS/ npx vite preview --port 4173 &
 *   npx playwright test e2e/sent-notifications-tabs.probe.spec.ts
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

test.describe('sent-notifications tabs (desktop)', () => {
  test.beforeEach(async ({ page }) => {
    await seedSession(page)
    await page.goto(base + '/#/sent-notifications')
    await page.evaluate(() => document.fonts.ready)
    await expect(page.getByTestId('sent-tab-email')).toBeVisible()
  })

  test('two channel tabs, one table at a time; search + filters work', async ({ page }) => {
    await expect(page.getByTestId('sent-tab-email')).toContainText('email · 5')
    await expect(page.getByTestId('sent-tab-sms')).toContainText('sms · 3')
    await expect(page.getByTestId('sent-notifications-table-email')).toBeVisible()
    await expect(page.getByTestId('sent-notifications-table-sms')).toHaveCount(0)
    // The toolbar select is styled (LMP parity), not a bare native one.
    await expect(page.getByTestId('sent-filter-status')).toHaveCSS('border-radius', '14px')

    // Switch tab: only the sms table renders now.
    await page.getByTestId('sent-tab-sms').click()
    await expect(page.getByTestId('sent-notifications-table-sms')).toBeVisible()
    await expect(page.getByTestId('sent-notifications-table-email')).toHaveCount(0)
    await expect(page.getByTestId('sent-notifications-table-sms')).toContainText('ADS-SRV-2026-000004')
    await expect(page.getByTestId('sent-notifications-table-sms')).not.toContainText('customer01@example.test')

    // Back to email: search narrows the active tab's rows.
    await page.getByTestId('sent-tab-email').click()
    await expect(page.getByTestId('sent-notifications-table-email')).toBeVisible()
    await page.getByTestId('sent-search').fill('customer03')
    await expect(page.getByTestId('sent-notifications-table-email')).toContainText('ADS-SRV-2026-000003')
    await expect(page.getByTestId('sent-notifications-table-email')).not.toContainText('ADS-SRV-2026-000005')
    await page.getByTestId('sent-search').fill('')

    // Status filter: only the failed email row remains.
    await page.getByTestId('sent-filter-status').selectOption('failed')
    await expect(page.getByTestId('sent-notifications-table-email')).toContainText('ADS-SRV-2026-000004')
    await expect(page.getByTestId('sent-notifications-table-email')).not.toContainText('ADS-SRV-2026-000003')
    await page.getByTestId('sent-filter-status').selectOption('')

    // Date range: from 2026-11-24 keeps the 24th/25th rows only.
    await page.getByTestId('sent-filter-from').fill('2026-11-24')
    await expect(page.getByTestId('sent-notifications-table-email')).toContainText('ADS-SRV-2026-000005')
    await expect(page.getByTestId('sent-notifications-table-email')).not.toContainText('ADS-SRV-2026-000003')
  })

  test('manual service create: customer + device are working dropdowns', async ({ page }) => {
    await page.goto(base + '/#/services')
    await expect(page.getByTestId('services-table')).toBeVisible()
    await page.getByTestId('service-manual-create').click()
    await expect(page.getByTestId('service-manual-modal')).toBeVisible()
    const customer = page.getByTestId('service-manual-customer')
    await expect(customer).toContainText('Demo Customer 01')
    await customer.selectOption('810001')
    await expect(customer).toHaveValue('810001')
    const device = page.getByTestId('service-manual-router')
    await expect(device).toContainText('srv-01')
    await device.selectOption('srv-01')
    await expect(device).toHaveValue('srv-01')
    await page.getByTestId('service-manual-package').fill('DS-MANUAL-99')
    await page.getByTestId('service-manual-quota').fill('64')
    await page.getByTestId('service-manual-submit').click()
    await expect(page.getByTestId('service-created')).toContainText('ADS-SRV-2026-000007')
    await expect(page.getByTestId('services-table')).toContainText('DS-MANUAL-99')
  })
})

test.describe('sent-notifications tabs (mobile 412px)', () => {
  test.use({ viewport: { width: 412, height: 915 } })

  test('tabs and filters fit and work at phone width', async ({ page }) => {
    await seedSession(page)
    await page.goto(base + '/#/sent-notifications')
    await page.evaluate(() => document.fonts.ready)
    await expect(page.getByTestId('sent-tab-email')).toBeVisible()
    await expect(page.getByTestId('sent-tab-sms')).toBeVisible()
    await expect(page.getByTestId('sent-notifications-table-email')).toBeVisible()
    await page.getByTestId('sent-tab-sms').click()
    await expect(page.getByTestId('sent-notifications-table-sms')).toBeVisible()
    await expect(page.getByTestId('sent-notifications-table-email')).toHaveCount(0)
    await page.getByTestId('sent-search').fill('customer05')
    await expect(page.getByTestId('sent-notifications-table-sms')).toContainText('ADS-SRV-2026-000005')
  })
})
