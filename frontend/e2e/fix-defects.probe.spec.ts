/**
 * Playwright probe — REPRODUCE-FIRST for the two defects found by the live
 * browser check of the round-3 demo (2026-12-01 ~15:48 Tehran, gh-pages
 * 69dfb39f, bundle BcMUGESI.js).
 *
 * DEFECT 1 — GitHub login button MISSING (round-3 item 11): the login
 * page shows Telegram + Google buttons but NO GitHub button, in either
 * theme. Root cause (in source): LoginPage.tsx only ever renders
 * telegram/google — the round-3 worker left GitHub out because "no
 * handler exists". This probe FAILS until the GitHub button exists and
 * signs in (demo mock) like the other two.
 *
 * DEFECT 2 — date converter rejects a valid Shamsi date (round-3 item
 * 15): with the converter source set to Shamsi (or Hijri), 1405/9/9 is
 * rejected as invalid, while Gregorian 2026/12/1 converts fine. This
 * probe FAILS until 1405/9/9 converts from Shamsi and a Hijri date
 * converts from Hijri.
 *
 * Run against a probe build from frontend/:
 *   VITE_BASE=/AutoDS/ VITE_DEMO_MODE=true npx vite build --outDir /tmp/autods-fix-probe/AutoDS
 *   python3 -m http.server 4173 --directory /tmp/autods-fix-probe &
 *   npx playwright test e2e/fix-defects.probe.spec.ts
 *
 * playwright.config.ts pins workers: 1 — do not raise it.
 */
import { test, expect } from '@playwright/test'

const base = process.env.PLAYWRIGHT_BASE_URL ?? 'http://127.0.0.1:4173'

async function loginAsDemo(page: import('@playwright/test').Page) {
  await page.addInitScript(() => {
    window.localStorage.setItem('autods.token', 'probe-token')
    window.localStorage.setItem(
      'autods.user',
      JSON.stringify({ username: 'demo', email: 'demo@autods.local', role: 'super_admin' }),
    )
  })
}

test.describe('defect 1 — GitHub login button', () => {
  test('login page shows Telegram, Google AND GitHub buttons (dark theme)', async ({ page }) => {
    await page.goto(base + '/AutoDS/#/login')
    await expect(page.getByTestId('login-page')).toBeVisible()
    await expect(page.getByTestId('login-social-telegram')).toBeVisible()
    await expect(page.getByTestId('login-social-google')).toBeVisible()
    await expect(page.getByTestId('login-social-github')).toBeVisible()
  })

  test('login page shows all three buttons (light theme)', async ({ page }) => {
    await page.addInitScript(() => {
      window.localStorage.setItem('autods.theme.mode', 'light')
    })
    await page.goto(base + '/AutoDS/#/login')
    await expect(page.getByTestId('login-page')).toBeVisible()
    await expect(page.locator('html[data-theme="light"]')).toHaveCount(1)
    await expect(page.getByTestId('login-social-github')).toBeVisible()
    await expect(page.getByTestId('login-social-telegram')).toBeVisible()
    await expect(page.getByTestId('login-social-google')).toBeVisible()
  })

  test('clicking GitHub signs in as the demo user (demo mock)', async ({ page }) => {
    await page.goto(base + '/AutoDS/#/login')
    await expect(page.getByTestId('login-social-github')).toBeVisible()
    await page.getByTestId('login-social-github').click()
    await expect(page.getByTestId('dashboard-summary')).toBeVisible({ timeout: 10_000 })
  })
})

async function openPopover(page: import('@playwright/test').Page) {
  await loginAsDemo(page)
  await page.goto(base + '/AutoDS/#/dashboard')
  await page.getByTestId('calendar-button').click()
  await expect(page.getByTestId('calendar-popover')).toBeVisible()
}

async function convert(
  page: import('@playwright/test').Page,
  source: 'jalali' | 'gregorian' | 'hijri',
  y: string,
  m: string,
  d: string,
) {
  await page.getByTestId(`calendar-converter-source-${source}`).click()
  await page.getByTestId('calendar-converter-year').fill(y)
  await page.getByTestId('calendar-converter-month').fill(m)
  await page.getByTestId('calendar-converter-day').fill(d)
  await page.getByTestId('calendar-convert').click()
}

test.describe('defect 2 — date converter from every system', () => {
  test('Shamsi 1405/9/9 converts (was rejected as invalid)', async ({ page }) => {
    await openPopover(page)
    await convert(page, 'jalali', '1405', '9', '9')
    await expect(page.getByTestId('calendar-converter-error')).toHaveCount(0)
    await expect(page.getByTestId('calendar-converter-result-gregorian')).toBeVisible()
    // The rendered date uses Persian digits in the fa UI.
    await expect(page.getByTestId('calendar-converter-result-gregorian')).toContainText('۲۰۲۶')
    await expect(page.getByTestId('calendar-converter-result-hijri')).toBeVisible()
    // The grid jumps to the converted date and selects it.
    expect(await page.locator('.cal-day.selected').getAttribute('data-testid')).toBe(
      'calendar-day-1405-09-09',
    )
  })

  test('Shamsi date typed in Persian digits converts too (live-check path)', async ({ page }) => {
    await openPopover(page)
    await convert(page, 'jalali', '۱۴۰۵', '۹', '۹')
    await expect(page.getByTestId('calendar-converter-error')).toHaveCount(0)
    await expect(page.getByTestId('calendar-converter-result-gregorian')).toBeVisible()
    await expect(page.getByTestId('calendar-converter-result-gregorian')).toContainText('۲۰۲۶')
  })

  test('Hijri 1448/6/21 converts (was rejected as invalid)', async ({ page }) => {
    await openPopover(page)
    await convert(page, 'hijri', '1448', '6', '21')
    await expect(page.getByTestId('calendar-converter-error')).toHaveCount(0)
    await expect(page.getByTestId('calendar-converter-result-gregorian')).toBeVisible()
    await expect(page.getByTestId('calendar-converter-result-jalali')).toBeVisible()
  })

  test('Gregorian 2026/12/1 still converts (control, was already working)', async ({ page }) => {
    await openPopover(page)
    await convert(page, 'gregorian', '2026', '12', '1')
    await expect(page.getByTestId('calendar-converter-error')).toHaveCount(0)
    await expect(page.getByTestId('calendar-converter-result-jalali')).toBeVisible()
    await expect(page.getByTestId('calendar-converter-result-jalali')).toContainText('۱۰ آذر ۱۴۰۵')
  })

  test('invalid input still shows an inline error (no regression)', async ({ page }) => {
    await openPopover(page)
    await convert(page, 'jalali', '1405', '13', '1')
    await expect(page.getByTestId('calendar-converter-error')).toBeVisible()
  })
})

test.describe('mobile viewports — 412px', () => {
  test.use({ viewport: { width: 412, height: 915 } })

  test('GitHub button visible and signs in at 412px', async ({ page }) => {
    await page.goto(base + '/AutoDS/#/login')
    await expect(page.getByTestId('login-social-github')).toBeVisible()
    await page.getByTestId('login-social-github').click()
    await expect(page.getByTestId('dashboard-summary')).toBeVisible({ timeout: 10_000 })
  })

  test('Persian-digit Shamsi conversion works at 412px', async ({ page }) => {
    await openPopover(page)
    await convert(page, 'jalali', '۱۴۰۵', '۹', '۹')
    await expect(page.getByTestId('calendar-converter-error')).toHaveCount(0)
    await expect(page.getByTestId('calendar-converter-result-gregorian')).toBeVisible()
  })
})

test.describe('mobile viewports — 360px', () => {
  test.use({ viewport: { width: 360, height: 640 } })

  test('GitHub button visible at 360px', async ({ page }) => {
    await page.goto(base + '/AutoDS/#/login')
    await expect(page.getByTestId('login-social-github')).toBeVisible()
    await expect(page.getByTestId('login-social-telegram')).toBeVisible()
    await expect(page.getByTestId('login-social-google')).toBeVisible()
  })

  test('Persian-digit Shamsi conversion works at 360px', async ({ page }) => {
    await openPopover(page)
    await convert(page, 'jalali', '۱۴۰۵', '۹', '۹')
    await expect(page.getByTestId('calendar-converter-error')).toHaveCount(0)
    await expect(page.getByTestId('calendar-converter-result-gregorian')).toBeVisible()
  })
})
