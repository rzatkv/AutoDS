/**
 * Playwright probe — VERIFY the saved-theme fix in REAL mode
 * (vite dev, VITE_CANNED_DATA=false, Django backend on 127.0.0.1:8000).
 *
 * Cycles Dark+midnight, Auto+forest, Light+default through the real
 * Settings UI and proves, at every step, that the theme is persisted
 * SERVER-SIDE (GET /users/me/preferences via the stored token), survives
 * a reload, survives logout/login, and arrives in a FRESH browser
 * (cross-device) after login.
 *
 * Run:
 *   cd backend && (Django runserver on 127.0.0.1:8000)
 *   cd frontend && VITE_CANNED_DATA=false npx vite --host 127.0.0.1 --port 5173
 *   PLAYWRIGHT_BASE_URL=http://127.0.0.1:5173 npx playwright test e2e/theme-persist-verify.probe.spec.ts
 *
 * playwright.config.ts pins workers: 1 — do not raise it.
 */
import { test, expect } from '@playwright/test'

const base = process.env.PLAYWRIGHT_BASE_URL ?? 'http://127.0.0.1:5173'

async function themeState(page: import('@playwright/test').Page) {
  return page.evaluate(() => ({
    resolved: document.documentElement.dataset.theme ?? null,
    preset: document.documentElement.dataset.preset ?? null,
    mode: window.localStorage.getItem('autods.theme.mode'),
    storedPreset: window.localStorage.getItem('autods.theme.preset'),
  }))
}

async function serverPrefs(page: import('@playwright/test').Page) {
  return page.evaluate(async () => {
    const token = window.localStorage.getItem('autods.token')
    const r = await fetch('/api/v1/users/me/preferences', {
      headers: { Authorization: `Bearer ${token}` },
    })
    return { status: r.status, body: await r.json() }
  })
}

async function loginAsDemo(page: import('@playwright/test').Page) {
  await page.getByTestId('login-username').fill('canned@autods.local')
  await page.getByTestId('login-password').fill('canned1234')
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

async function setTheme(page: import('@playwright/test').Page, mode: 'light' | 'dark' | 'auto', preset: string) {
  await page.goto(base + '/#/settings')
  await expect(page.getByTestId('theme-picker')).toBeVisible()
  await page.getByTestId(`theme-mode-${mode}`).click()
  await page.getByTestId(`theme-preset-${preset}`).click()
  await page.waitForTimeout(1500)
}

test('VERIFY (real mode): dark/midnight, auto/forest, light/default persist server-side', async ({ page }) => {
  page.on('response', (res) => {
    if (res.url().includes('/users/me/preferences')) {
      console.log(`VERIFY-API ${res.request().method()} /users/me/preferences -> ${res.status()}`)
    }
  })

  await page.goto(base + '/#/login')
  await expect(page.getByTestId('login-page')).toBeVisible()
  await loginAsDemo(page)
  await page.waitForTimeout(1000)

  const cases: Array<{ mode: 'light' | 'dark' | 'auto'; preset: string }> = [
    { mode: 'dark', preset: 'midnight' },
    { mode: 'auto', preset: 'forest' },
    { mode: 'light', preset: 'default' },
  ]
  for (const c of cases) {
    await setTheme(page, c.mode, c.preset)
    const dom = await themeState(page)
    const srv = await serverPrefs(page)
    console.log(
      `VERIFY ${c.mode}/${c.preset}: dom resolved=${dom.resolved} preset=${dom.preset} mode=${dom.mode} | ` +
        `server status=${srv.status} mode=${srv.body.theme_mode} preset=${srv.body.theme_preset}`,
    )
    expect.soft(srv.status).toBe(200)
    expect.soft(srv.body.theme_mode).toBe(c.mode)
    expect.soft(srv.body.theme_preset).toBe(c.preset)
    expect.soft(dom.mode).toBe(c.mode)
    expect.soft(dom.preset).toBe(c.preset)
    if (c.mode !== 'auto') {
      expect.soft(dom.resolved).toBe(c.mode)
    }
    // Reload while logged in — the saved theme must survive.
    await page.reload()
    await expect(page.getByTestId('main-nav')).toBeVisible()
    await page.waitForTimeout(800)
    const afterReload = await themeState(page)
    console.log(`VERIFY ${c.mode}/${c.preset} after reload: resolved=${afterReload.resolved} preset=${afterReload.preset} mode=${afterReload.mode}`)
    expect.soft(afterReload.mode).toBe(c.mode)
    expect.soft(afterReload.preset).toBe(c.preset)
    if (c.mode !== 'auto') {
      expect.soft(afterReload.resolved).toBe(c.mode)
    }
  }

  // Logout: the login page must show the last stored theme (light/default).
  await page.getByTestId('profile-menu-button').click()
  await page.getByTestId('logout').click()
  await expect(page.getByTestId('login-page')).toBeVisible()
  const loginPage = await themeState(page)
  console.log(`VERIFY login page after logout: resolved=${loginPage.resolved} preset=${loginPage.preset} mode=${loginPage.mode}`)
  expect.soft(loginPage.mode).toBe('light')
  expect.soft(loginPage.preset).toBe('default')
  expect.soft(loginPage.resolved).toBe('light')

  // Log in again — the saved theme must come back.
  await loginAsDemo(page)
  await page.waitForTimeout(1000)
  const relogin = await themeState(page)
  console.log(`VERIFY after re-login: resolved=${relogin.resolved} preset=${relogin.preset} mode=${relogin.mode}`)
  expect.soft(relogin.mode).toBe('light')
  expect.soft(relogin.preset).toBe('default')
  expect.soft(relogin.resolved).toBe('light')
  console.log('VERIFY-DONE')
})

test('VERIFY (real mode, cross-device): fresh browser gets the saved light/default', async ({ browser }) => {
  const ctx = await browser.newContext()
  const page = await ctx.newPage()
  await page.goto(base + '/#/login')
  await expect(page.getByTestId('login-page')).toBeVisible()
  await loginAsDemo(page)
  await page.waitForTimeout(1500)
  const st = await themeState(page)
  const srv = await serverPrefs(page)
  console.log(
    `VERIFY-XDEV after login: resolved=${st.resolved} preset=${st.preset} mode=${st.mode} | ` +
      `server status=${srv.status} mode=${srv.body.theme_mode} preset=${srv.body.theme_preset}`,
  )
  expect.soft(srv.status).toBe(200)
  expect.soft(srv.body.theme_mode).toBe('light')
  expect.soft(srv.body.theme_preset).toBe('default')
  expect.soft(st.mode).toBe('light')
  expect.soft(st.preset).toBe('default')
  expect.soft(st.resolved).toBe('light')
  await ctx.close()
  console.log('VERIFY-XDEV-DONE')
})
