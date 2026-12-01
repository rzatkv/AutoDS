/**
 * Playwright probe — REPRODUCE the saved-theme-not-persisting bug
 * (user, 2026-11-30, both projects; AutoDS side).
 *
 * Reported flow: admin sets a theme (light/dark/auto + preset), logs
 * out, logs in again — and the DEFAULT theme returns instead of the
 * saved one. The login page also shows the default theme.
 *
 * This probe does the exact flow with a REAL UI login (no seeded
 * token) and records the theme at every step, using soft expectations
 * so one failure does not hide the rest. Run against the demo build:
 *
 *   VITE_BASE=/AutoDS/ VITE_DEMO_MODE=true npx vite build --outDir /tmp/autods-theme-probe/AutoDS
 *   python3 -m http.server 4173 --directory /tmp/autods-theme-probe &
 *   npx playwright test e2e/theme-persist-repro.probe.spec.ts
 *
 * playwright.config.ts pins workers: 1 — do not raise it.
 */
import { test, expect } from '@playwright/test'

const base = process.env.PLAYWRIGHT_BASE_URL ?? 'http://127.0.0.1:4173'

type ThemeSnapshot = {
  resolved: string | null
  preset: string | null
  mode: string | null
  storedPreset: string | null
  storedResolved: string | null
  hasToken: boolean
}

async function themeState(page: import('@playwright/test').Page): Promise<ThemeSnapshot> {
  return page.evaluate(() => ({
    resolved: document.documentElement.dataset.theme ?? null,
    preset: document.documentElement.dataset.preset ?? null,
    mode: window.localStorage.getItem('autods.theme.mode'),
    storedPreset: window.localStorage.getItem('autods.theme.preset'),
    storedResolved: window.localStorage.getItem('autods.theme'),
    hasToken: window.localStorage.getItem('autods.token') !== null,
  }))
}

function logStep(log: Array<{ step: string; state: ThemeSnapshot }>, step: string, state: ThemeSnapshot) {
  log.push({ step, state })
  console.log(
    `THEME-STEP ${step}: resolved=${state.resolved} preset=${state.preset} ` +
      `mode=${state.mode} storedPreset=${state.storedPreset} storedResolved=${state.storedResolved} token=${state.hasToken}`,
  )
}

async function loginAsDemo(page: import('@playwright/test').Page) {
  await page.getByTestId('demo-fill').click()
  // The custom (offline) captcha is ON by default in demo mode: solve the
  // arithmetic challenge shown on the form before submitting. Wait briefly
  // for the question to appear; if no captcha is shown, this is a no-op.
  const question = page.getByTestId('login-captcha-question')
  const appeared = await question.waitFor({ state: 'visible', timeout: 5000 }).then(() => true).catch(() => false)
  if (appeared) {
    const text = (await question.textContent()) ?? ''
    const m = text.match(/(\d+)\s*([+\-×*x])\s*(\d+)/)
    if (m) {
      const a = Number(m[1])
      const b = Number(m[3])
      const answer = m[2] === '+' ? a + b : m[2] === '-' ? a - b : a * b
      await page.getByTestId('login-captcha-answer').fill(String(answer))
    }
  }
  await page.getByTestId('login-form').locator('button[type="submit"]').first().click()
  await expect(page.getByTestId('dashboard-summary')).toBeVisible({ timeout: 15_000 })
}

async function logout(page: import('@playwright/test').Page) {
  await page.getByTestId('profile-menu-button').click()
  await page.getByTestId('logout').click()
  await expect(page.getByTestId('login-page')).toBeVisible({ timeout: 10_000 })
}

test('REPRO: set Light+ocean, logout, login again — theme must survive', async ({ page }) => {
  const log: Array<{ step: string; state: ThemeSnapshot }> = []

  // 1. Fresh browser, login page first paint.
  await page.goto(base + '/AutoDS/#/login')
  await expect(page.getByTestId('login-page')).toBeVisible()
  logStep(log, '1-fresh-login-page', await themeState(page))

  // 2. Real UI login as demo.
  await loginAsDemo(page)
  logStep(log, '2-after-login', await themeState(page))

  // 3. Set Light + ocean in Settings.
  await page.goto(base + '/AutoDS/#/settings')
  await expect(page.getByTestId('theme-picker')).toBeVisible()
  await page.getByTestId('theme-mode-light').click()
  await page.getByTestId('theme-preset-ocean').click()
  await page.waitForTimeout(500)
  const afterSet = await themeState(page)
  logStep(log, '3-after-set-light-ocean', afterSet)
  expect.soft(afterSet.resolved).toBe('light')
  expect.soft(afterSet.preset).toBe('ocean')
  expect.soft(afterSet.mode).toBe('light')
  expect.soft(afterSet.storedPreset).toBe('ocean')

  // 4. Reload while logged in.
  await page.reload()
  await expect(page.getByTestId('main-nav')).toBeVisible()
  const afterReload = await themeState(page)
  logStep(log, '4-reload-logged-in', afterReload)
  expect.soft(afterReload.resolved).toBe('light')
  expect.soft(afterReload.preset).toBe('ocean')

  // 5. Log out — the login page must show the last stored theme.
  await logout(page)
  const afterLogout = await themeState(page)
  logStep(log, '5-after-logout-login-page', afterLogout)
  expect.soft(afterLogout.resolved).toBe('light')
  expect.soft(afterLogout.preset).toBe('ocean')
  expect.soft(afterLogout.mode).toBe('light')
  expect.soft(afterLogout.storedPreset).toBe('ocean')

  // 6. Reload the login page (fresh boot, logged out).
  await page.reload()
  await expect(page.getByTestId('login-page')).toBeVisible()
  const afterLoginReload = await themeState(page)
  logStep(log, '6-login-page-after-reload', afterLoginReload)
  expect.soft(afterLoginReload.resolved).toBe('light')
  expect.soft(afterLoginReload.preset).toBe('ocean')

  // 7. Log in again — the saved theme must come back.
  await loginAsDemo(page)
  const afterRelogin = await themeState(page)
  logStep(log, '7-after-relogin', afterRelogin)
  expect.soft(afterRelogin.resolved).toBe('light')
  expect.soft(afterRelogin.preset).toBe('ocean')
  expect.soft(afterRelogin.mode).toBe('light')
  expect.soft(afterRelogin.storedPreset).toBe('ocean')

  // 8. One more reload logged in.
  await page.reload()
  await expect(page.getByTestId('main-nav')).toBeVisible()
  const final = await themeState(page)
  logStep(log, '8-final-reload', final)
  expect.soft(final.resolved).toBe('light')
  expect.soft(final.preset).toBe('ocean')

  console.log(`THEME-REPRO-DONE steps=${log.length}`)
})
