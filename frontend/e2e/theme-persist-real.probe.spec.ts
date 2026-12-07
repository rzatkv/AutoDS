/**
 * Playwright probe — REPRODUCE the saved-theme-not-persisting bug in
 * REAL mode (vite dev, VITE_CANNED_DATA=false, Django backend on
 * 127.0.0.1:8000). Same flow as the demo probe: real UI login as the
 * demo admin, set Light+ocean, logout, login again, record the theme
 * at every step — plus the /users/me/preferences response statuses,
 * which show whether the server sync actually works.
 *
 * Run:
 *   cd backend && (Django runserver on 127.0.0.1:8000)
 *   cd frontend && VITE_CANNED_DATA=false npx vite --host 127.0.0.1 --port 5173
 *   PLAYWRIGHT_BASE_URL=http://127.0.0.1:5173 npx playwright test e2e/theme-persist-real.probe.spec.ts
 *
 * playwright.config.ts pins workers: 1 — do not raise it.
 */
import { test, expect } from '@playwright/test'

const base = process.env.PLAYWRIGHT_BASE_URL ?? 'http://127.0.0.1:5173'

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

function logStep(step: string, state: ThemeSnapshot) {
  console.log(
    `REAL-STEP ${step}: resolved=${state.resolved} preset=${state.preset} ` +
      `mode=${state.mode} storedPreset=${state.storedPreset} storedResolved=${state.storedResolved} token=${state.hasToken}`,
  )
}

async function loginAsDemo(page: import('@playwright/test').Page) {
  // Real mode has NO canned-fill button (the canned-credentials box is a
  // canned-data-mode feature only) — fill the real form directly.
  await page.getByTestId('login-username').fill('canned@autods.local')
  await page.getByTestId('login-password').fill('canned1234')
  // Captcha is ON by default in real mode (custom offline challenge,
  // minted by the server). Wait briefly for the question to appear,
  // then solve it; if no captcha is shown, this is a no-op.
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

test('REPRO (real mode): set Light+ocean, logout, login again — theme must survive', async ({ page }) => {
  // Record every /users/me/preferences response status.
  page.on('response', (res) => {
    if (res.url().includes('/users/me/preferences')) {
      console.log(`REAL-API ${res.request().method()} /users/me/preferences -> ${res.status()}`)
    }
  })

  await page.goto(base + '/#/login')
  await expect(page.getByTestId('login-page')).toBeVisible()
  logStep('1-fresh-login-page', await themeState(page))

  await loginAsDemo(page)
  await page.waitForTimeout(1000)
  logStep('2-after-login', await themeState(page))

  await page.goto(base + '/#/settings')
  await expect(page.getByTestId('theme-picker')).toBeVisible()
  await page.getByTestId('theme-mode-light').click()
  await page.getByTestId('theme-preset-ocean').click()
  await page.waitForTimeout(1500)
  const afterSet = await themeState(page)
  logStep('3-after-set-light-ocean', afterSet)
  expect.soft(afterSet.resolved).toBe('light')
  expect.soft(afterSet.preset).toBe('ocean')

  await page.reload()
  await expect(page.getByTestId('main-nav')).toBeVisible()
  await page.waitForTimeout(1000)
  const afterReload = await themeState(page)
  logStep('4-reload-logged-in', afterReload)
  expect.soft(afterReload.resolved).toBe('light')
  expect.soft(afterReload.preset).toBe('ocean')

  await logout(page)
  const afterLogout = await themeState(page)
  logStep('5-after-logout-login-page', afterLogout)
  expect.soft(afterLogout.resolved).toBe('light')
  expect.soft(afterLogout.preset).toBe('ocean')

  await page.reload()
  await expect(page.getByTestId('login-page')).toBeVisible()
  const afterLoginReload = await themeState(page)
  logStep('6-login-page-after-reload', afterLoginReload)
  expect.soft(afterLoginReload.resolved).toBe('light')
  expect.soft(afterLoginReload.preset).toBe('ocean')

  await loginAsDemo(page)
  await page.waitForTimeout(1000)
  const afterRelogin = await themeState(page)
  logStep('7-after-relogin', afterRelogin)
  expect.soft(afterRelogin.resolved).toBe('light')
  expect.soft(afterRelogin.preset).toBe('ocean')

  await page.reload()
  await expect(page.getByTestId('main-nav')).toBeVisible()
  await page.waitForTimeout(1000)
  const final = await themeState(page)
  logStep('8-final-reload', final)
  expect.soft(final.resolved).toBe('light')
  expect.soft(final.preset).toBe('ocean')

  console.log('REAL-REPRO-DONE')
})

test('REPRO (real mode, cross-device): theme set in one browser must arrive in a fresh browser', async ({ browser }) => {
  // Device A: log in, set Light+ocean, log out.
  const ctxA = await browser.newContext()
  const pageA = await ctxA.newPage()
  pageA.on('response', (res) => {
    if (res.url().includes('/users/me/preferences')) {
      console.log(`XDEV-A ${res.request().method()} /users/me/preferences -> ${res.status()}`)
    }
  })
  await pageA.goto(base + '/#/login')
  await expect(pageA.getByTestId('login-page')).toBeVisible()
  await loginAsDemo(pageA)
  await pageA.goto(base + '/#/settings')
  await expect(pageA.getByTestId('theme-picker')).toBeVisible()
  await pageA.getByTestId('theme-mode-light').click()
  await pageA.getByTestId('theme-preset-ocean').click()
  await pageA.waitForTimeout(1500)
  const setA = await themeState(pageA)
  console.log(`XDEV-A after-set: resolved=${setA.resolved} preset=${setA.preset}`)
  expect.soft(setA.resolved).toBe('light')
  expect.soft(setA.preset).toBe('ocean')
  await logout(pageA)
  await ctxA.close()

  // Device B: a FRESH browser (empty localStorage) logs in as the same admin.
  const ctxB = await browser.newContext()
  const pageB = await ctxB.newPage()
  pageB.on('response', (res) => {
    if (res.url().includes('/users/me/preferences')) {
      console.log(`XDEV-B ${res.request().method()} /users/me/preferences -> ${res.status()}`)
    }
  })
  await pageB.goto(base + '/#/login')
  await expect(pageB.getByTestId('login-page')).toBeVisible()
  const freshLogin = await themeState(pageB)
  console.log(`XDEV-B fresh-login-page: resolved=${freshLogin.resolved} preset=${freshLogin.preset} mode=${freshLogin.mode}`)
  await loginAsDemo(pageB)
  await pageB.waitForTimeout(1500)
  const afterLoginB = await themeState(pageB)
  console.log(`XDEV-B after-login: resolved=${afterLoginB.resolved} preset=${afterLoginB.preset} mode=${afterLoginB.mode}`)
  // THE BUG: pre-fix this is dark/default (server never saved the theme);
  // post-fix it must be the saved light/ocean.
  expect.soft(afterLoginB.resolved).toBe('light')
  expect.soft(afterLoginB.preset).toBe('ocean')
  expect.soft(afterLoginB.mode).toBe('light')
  expect.soft(afterLoginB.storedPreset).toBe('ocean')
  await ctxB.close()
  console.log('XDEV-DONE')
})
