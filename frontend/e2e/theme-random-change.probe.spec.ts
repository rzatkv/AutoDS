/**
 * Playwright probe — random theme change (user, 2026-12-01).
 *
 * The user reported the theme suddenly changing to something else at
 * random even though the admin did not set it (reported for
 * LicenseManagerPro; same theme system here). Two causes in AutoDS:
 *
 * 1. The AppProvider mount effect called applyTheme() with the
 *    *resolved* theme, which overwrote a stored 'auto' mode with
 *    light/dark on every boot — the admin's auto choice was destroyed.
 * 2. The ThemePicker kept a live matchMedia('(prefers-color-scheme:
 *    dark)') 'change' listener in auto mode, so an OS dark-mode flip
 *    (phone schedule / battery saver) re-applied the theme mid-session
 *    with no admin action.
 *
 * Fixed: the mount effect is DOM-only (applyResolvedTheme — the stored
 * mode is only ever changed by an explicit picker/toggle action), and
 * auto resolves the OS theme only at apply/load time (no live
 * listener). This probe pins both: the saved theme survives reloads,
 * and an OS flip while the app is open does not change the theme.
 *
 * Run against the vite preview of the demo dist (VITE_BASE=/AutoDS/):
 *
 *   VITE_BASE=/AutoDS/ VITE_DEMO_MODE=true npm run build
 *   VITE_BASE=/AutoDS/ npx vite preview --host 127.0.0.1 --port 4173 --strictPort &
 *   npx playwright test e2e/theme-random-change.probe.spec.ts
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
      JSON.stringify({ name: 'probe', email: 'probe@example.com' }),
    )
  })
}

async function themeState(page: import('@playwright/test').Page) {
  return page.evaluate(() => ({
    resolved: document.documentElement.dataset.theme ?? null,
    preset: document.documentElement.dataset.preset ?? null,
    mode: window.localStorage.getItem('autods.theme.mode'),
    storedPreset: window.localStorage.getItem('autods.theme.preset'),
  }))
}

test('saved theme survives reloads unchanged', async ({ page }) => {
  await seedSession(page)
  await page.goto(base + '/AutoDS/#/dashboard')
  await expect(page.getByTestId('main-nav')).toBeVisible()
  // Seed AFTER the first load (addInitScript would re-seed on every
  // reload and hide a clobber); then reload several times.
  await page.evaluate(() => {
    window.localStorage.setItem('autods.theme.mode', 'dark')
    window.localStorage.setItem('autods.theme.preset', 'ocean')
  })
  for (let i = 0; i < 3; i++) {
    await page.reload()
    await expect(page.getByTestId('main-nav')).toBeVisible()
    const s = await themeState(page)
    expect(s).toEqual({ resolved: 'dark', preset: 'ocean', mode: 'dark', storedPreset: 'ocean' })
  }
})

test('auto mode: OS flip while open does not change the theme; reload re-resolves', async ({
  page,
}) => {
  await seedSession(page)
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.goto(base + '/AutoDS/#/dashboard')
  await expect(page.getByTestId('main-nav')).toBeVisible()
  await page.evaluate(() => {
    window.localStorage.setItem('autods.theme.mode', 'auto')
    window.localStorage.setItem('autods.theme.preset', 'ocean')
  })
  await page.reload()
  await expect(page.getByTestId('main-nav')).toBeVisible()
  let s = await themeState(page)
  expect(s).toEqual({ resolved: 'dark', preset: 'ocean', mode: 'auto', storedPreset: 'ocean' })

  // Flip the OS to light WITHOUT reloading: the theme must not move.
  await page.emulateMedia({ colorScheme: 'light' })
  await page.waitForTimeout(800)
  s = await themeState(page)
  expect(s).toEqual({ resolved: 'dark', preset: 'ocean', mode: 'auto', storedPreset: 'ocean' })

  // A reload re-resolves auto from the (now light) OS — and the stored
  // mode is still 'auto', not rewritten to 'light' by the boot.
  await page.reload()
  await expect(page.getByTestId('main-nav')).toBeVisible()
  s = await themeState(page)
  expect(s).toEqual({ resolved: 'light', preset: 'ocean', mode: 'auto', storedPreset: 'ocean' })
})
