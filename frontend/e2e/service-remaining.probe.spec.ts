/**
 * Playwright probe — remaining traffic in the service-details popup
 * (user, 2026-12-01 ~12:12 Tehran).
 *
 * The service-details popup (the edit modal on #/services, opened by
 * a row click) must show the remaining traffic for the current
 * period: purchased, used, remaining, and WHICH BASIS (download /
 * upload / both) the numbers were calculated on — the same numbers
 * the WHMCS module shows, from service_to_dict.
 *
 * Seed service 1 (mock): purchased 256 GiB, used 80 GiB, remaining
 * 176 GiB, basis both (explicit 'total' on the service).
 *
 * Run against the vite dev server (current src; the coordinator owns
 * the dist rebuild), from frontend/:
 *
 *   npx vite --port 4173 --strictPort --host 127.0.0.1 &
 *   npx playwright test e2e/service-remaining.probe.spec.ts
 *
 * playwright.config.ts pins workers: 1 — parallel Chromium tabs crash
 * under this VM's memory pressure. Do not raise it.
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
    // Latin digits in the assertions below.
    window.localStorage.setItem('autods.lang', 'en')
  })
}

test.describe('service details popup: remaining traffic', () => {
  test.beforeEach(async ({ page }) => {
    await seedSession(page)
    await page.goto(base + '/#/services')
    await page.evaluate(() => document.fonts.ready)
    await expect(page.getByTestId('services-table')).toBeVisible()
  })

  test('desktop: popup shows purchased, used, remaining and the resolved basis', async ({ page }) => {
    // The resolved basis is also shown in the table.
    await expect(page.getByTestId('service-basis-1')).toContainText('Download + upload')
    await page.getByTestId('service-edit-1').click()
    await expect(page.getByTestId('service-edit-modal')).toBeVisible()

    const block = page.getByTestId('service-remaining-block')
    await expect(block).toBeVisible()
    await expect(page.getByTestId('service-remaining-purchased')).toContainText('256.0 GB')
    await expect(page.getByTestId('service-remaining-used')).toContainText('80.0 GB')
    await expect(page.getByTestId('service-remaining-value')).toContainText('176.0 GB')
    await expect(page.getByTestId('service-remaining-basis')).toContainText('Download + upload')
    await expect(page.getByTestId('service-remaining-basis')).toContainText('service setting')
  })

  test('412px: the remaining block is reachable and readable', async ({ page }) => {
    await page.setViewportSize({ width: 412, height: 900 })
    await page.getByTestId('service-edit-1').click()
    await expect(page.getByTestId('service-edit-modal')).toBeVisible()

    const block = page.getByTestId('service-remaining-block')
    // The modal scrolls: the block must be reachable by scrolling,
    // not clipped away below the fold.
    await block.scrollIntoViewIfNeeded()
    await expect(block).toBeVisible()
    await expect(page.getByTestId('service-remaining-purchased')).toContainText('256.0 GB')
    await expect(page.getByTestId('service-remaining-used')).toContainText('80.0 GB')
    await expect(page.getByTestId('service-remaining-value')).toContainText('176.0 GB')
    await expect(page.getByTestId('service-remaining-basis')).toContainText('Download + upload')
  })
})
