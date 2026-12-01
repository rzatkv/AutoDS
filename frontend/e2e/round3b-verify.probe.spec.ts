/**
 * Playwright probe — worker B2 verification (AutoDS round 3, 2026-12-01).
 *
 * Covers the B-scope UI the earlier probes did not: the device
 * connection-test button (row + create-form ad-hoc), the NfSen servers
 * page, and the traffic-basis cascade controls (service edit select,
 * Settings default-basis section). The device-typing regression and
 * the service-remaining popup have their own probes
 * (device-typing.probe.spec.ts, service-remaining.probe.spec.ts).
 *
 * Run against the probe build (the coordinator owns the dist rebuild),
 * from frontend/:
 *
 *   VITE_BASE=/AutoDS/ VITE_DEMO_MODE=true npx vite build --outDir /tmp/autods-round3b/AutoDS
 *   python3 -m http.server 4174 --bind 127.0.0.1 --directory /tmp/autods-round3b &
 *   PLAYWRIGHT_BASE_URL=http://127.0.0.1:4174/AutoDS npx playwright test e2e/round3b-verify.probe.spec.ts
 *
 * The demo mock answers the test-connection calls honestly (mock: true,
 * TCP reachability only, no SSH auth) — the assertions check for that
 * wording, not for a real SSH login.
 * playwright.config.ts pins workers: 1. Do not raise it.
 */
import { test, expect } from '@playwright/test'

const base = process.env.PLAYWRIGHT_BASE_URL ?? 'http://127.0.0.1:4173'

async function seedSession(page: import('@playwright/test').Page) {
  await page.addInitScript(() => {
    window.localStorage.setItem('autods.token', 'probe-token')
    window.localStorage.setItem(
      'autods.user',
      JSON.stringify({ username: 'demo', email: 'demo@autods.local', role: 'super_admin' }),
    )
    window.localStorage.setItem('autods.lang', 'en')
  })
}

test.describe('round 3 B: connection test + NfSen page + basis controls', () => {
  test('row test-connection button shows an honest mock/TCP-only result inline', async ({ page }) => {
    await seedSession(page)
    await page.goto(base + '/#/devices')
    await page.evaluate(() => document.fonts.ready)
    await expect(page.getByTestId('devices-table')).toBeVisible()

    await page.getByTestId('device-test-1').click()
    const result = page.getByTestId('device-test-result-1')
    await expect(result).toBeVisible()
    await expect(result).toContainText('Mock')
    await expect(result).toContainText('TCP')
  })

  test('create-form ad-hoc test runs before save and reports inline', async ({ page }) => {
    await seedSession(page)
    await page.goto(base + '/#/devices')
    await page.evaluate(() => document.fonts.ready)
    await expect(page.getByTestId('devices-table')).toBeVisible()

    await page.getByTestId('device-create').click()
    await expect(page.getByTestId('device-create-modal')).toBeVisible()
    await page.getByTestId('device-create-address').pressSequentially('10.200.0.99', { delay: 20 })
    await page.getByTestId('device-create-test').click()
    const result = page.getByTestId('device-create-test-result')
    await expect(result).toBeVisible()
    await expect(result).toContainText('10.200.0.99')
    await expect(result).toContainText('Mock')
  })

  test('NfSen servers page: spec table + mock note, desktop', async ({ page }) => {
    await seedSession(page)
    await page.goto(base + '/#/nfsen')
    await page.evaluate(() => document.fonts.ready)
    const table = page.getByTestId('nfsen-table')
    await expect(table).toBeVisible()
    await expect(table).toContainText('lab-src-01')
    await expect(table).toContainText('127.0.0.1')
    await expect(table).toContainText('2055')
    await expect(table).toContainText('Active')
    // The demo pull is mock and the page must say so.
    await expect(page.locator('body')).toContainText('mock')
  })

  test('412px: NfSen page table is reachable', async ({ page }) => {
    await page.setViewportSize({ width: 412, height: 900 })
    await seedSession(page)
    await page.goto(base + '/#/nfsen')
    await page.evaluate(() => document.fonts.ready)
    const table = page.getByTestId('nfsen-table')
    await table.scrollIntoViewIfNeeded()
    await expect(table).toBeVisible()
    await expect(table).toContainText('lab-src-01')
  })

  test('basis cascade: resolved basis shown; service edit select saves', async ({ page }) => {
    await seedSession(page)
    await page.goto(base + '/#/services')
    await page.evaluate(() => document.fonts.ready)
    await expect(page.getByTestId('services-table')).toBeVisible()
    await expect(page.getByTestId('service-basis-1')).toContainText('Download + upload')

    await page.getByTestId('service-edit-5').click()
    await expect(page.getByTestId('service-edit-modal')).toBeVisible()
    const select = page.getByTestId('service-edit-basis')
    await expect(select).toBeVisible()
    await select.selectOption('in')
    await page.getByTestId('service-edit-submit').click()
    await expect(page.getByTestId('service-basis-5')).toContainText('Download')
  })

  test('Settings: system default traffic basis is editable and saves', async ({ page }) => {
    await seedSession(page)
    await page.goto(base + '/#/settings?tab=sync')
    await page.evaluate(() => document.fonts.ready)
    const section = page.getByTestId('default-traffic-basis-section')
    await section.scrollIntoViewIfNeeded()
    await expect(section).toBeVisible()
    const select = page.getByTestId('default-traffic-basis')
    await select.selectOption('both')
    await page.getByTestId('default-traffic-basis-save').click()
    await expect(page.getByTestId('default-traffic-basis-saved')).toBeVisible()
  })
})
