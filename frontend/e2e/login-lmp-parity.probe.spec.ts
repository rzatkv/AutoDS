/**
 * Playwright probe — AutoDS login vs LMP login parity (2026-12-01).
 *
 * User report (2026-12-01, from his phone): the AutoDS login is STILL
 * big and not like LicenseManagerPro. The fix round restructured the
 * AutoDS login to LMP's Login.css (v3.0.19/v3.0.20) exactly: the layout
 * is a transparent flex container (no wrapping glass card), the hero
 * is bare text on the gradient, the form is its own 340px glass card,
 * the form logo hides on phones, the hero is capped at 288px on
 * phones, and social login is a separate panel beside the form.
 *
 * This probe measures BOTH demo logins at the same viewports and
 * asserts they match within a small tolerance:
 * - desktop 1280x800 (dark), phones 412x915 + 360x800 (dark),
 *   412x915 (light), 360x640 (dark, very-short tier).
 * - AutoDS served from a probe demo build
 *   (VITE_BASE=/AutoDS/ VITE_DEMO_MODE=true vite build), LMP served
 *   from the local v3.0.20 demo build
 *   (~/workspace/license-manager-pro/frontend/build, main.787a431f.js).
 * - Both forced to fa + the named theme via localStorage so the
 *   comparison is apples-to-apples.
 *
 * Deliberate differences (asserted as recorded, not as equal):
 * - AutoDS demo captcha is ON (custom math), LMP demo captcha is OFF:
 *   the AutoDS form is taller by exactly the captcha block, so the
 *   form-height comparison subtracts the captcha block height.
 * - AutoDS social is Telegram + Google only (user, 2026-12-01);
 *   LMP demo also shows GitHub: the panels differ by one button.
 * - AutoDS hero slides carry a 30px icon each (2026-11-30 addition).
 * - LMP's mobile social panel renders 250px, not the 340px its own
 *   `@media (max-width:768px)` rule intends: LMP's base
 *   `.social-panel{width:250px}` sits AFTER that media-query rule in
 *   its built CSS, so the base wins at equal specificity. AutoDS
 *   implements the intended 340px (same width as the form); the fix
 *   belongs in LMP's Login.css, not here.
 *
 * Run:
 *   VITE_BASE=/AutoDS/ VITE_DEMO_MODE=true npx vite build --outDir /tmp/autods-login-parity/AutoDS
 *   python3 -m http.server 4173 --directory /tmp/autods-login-parity &
 *   python3 -m http.server 4174 --directory ~/workspace/license-manager-pro/frontend/build &
 *   npx playwright test e2e/login-lmp-parity.probe.spec.ts
 *
 * playwright.config.ts pins workers: 1 — do not raise it.
 */
import { test, expect } from '@playwright/test'
import type { Page } from '@playwright/test'

const AUTODS = 'http://127.0.0.1:4173/AutoDS/#/login'
const LMP = 'http://127.0.0.1:4174/'

type Box = { x: number; y: number; width: number; height: number }
type LoginMetrics = {
  layout: Box
  layoutBg: string
  layoutGap: string
  layoutPadding: string
  hero: Box
  heroBg: string
  heroColor: string
  heroTextAlign: string
  form: Box
  formBg: string
  formRadius: string
  formLogoDisplay: string
  captchaH: number
  panel: Box | null
  panelButtons: number
  scrollH: number
  viewportH: number
  scrollW: number
  viewportW: number
}

async function box(page: Page, selector: string): Promise<Box | null> {
  const el = await page.$(selector)
  if (!el) return null
  return el.boundingBox()
}

async function style(page: Page, selector: string, prop: string): Promise<string> {
  const el = await page.$(selector)
  if (!el) return ''
  return el.evaluate(
    (element, p) => getComputedStyle(element).getPropertyValue(p),
    prop,
  )
}

async function waitForStableBox(page: Page, selector: string): Promise<void> {
  let prev: Box | null = null
  for (let i = 0; i < 10; i++) {
    const cur = await box(page, selector)
    if (prev && cur && Math.abs(cur.width - prev.width) < 0.5 && Math.abs(cur.height - prev.height) < 0.5) return
    prev = cur
    await page.waitForTimeout(300)
  }
}

async function measure(
  page: Page,
  url: string,
  storage: Record<string, string>,
  viewport: { width: number; height: number },
  app: 'autods' | 'lmp',
): Promise<LoginMetrics> {
  await page.setViewportSize(viewport)
  await page.addInitScript((entries: [string, string][]) => {
    for (const [k, v] of entries) window.localStorage.setItem(k, v)
  }, Object.entries(storage))
  await page.goto(url)
  await expect(page.locator('.login-form')).toBeVisible()
  await expect(page.locator('.login-hero-slide.active')).toBeVisible()
  if (app === 'autods') {
    // Demo captcha is ON: wait for the challenge box so the form is
    // measured at its full height, then subtract the block below.
    await expect(page.locator('.login-captcha')).toBeVisible()
    await expect(page.getByTestId('login-captcha-question')).toBeVisible()
    await expect(page.locator('.social-panel')).toBeVisible()
    expect(await page.locator('[data-testid="login-social-github"]').count()).toBe(0)
  } else {
    await expect(page.locator('.social-panel')).toBeVisible()
    expect(await page.locator('.captcha-box').count()).toBe(0)
  }
  // The form/panel entrance animation (login-rise, 0.55s, scale 0.98)
  // is still running when the elements first become visible: measure
  // after it finishes or every box reads ~2% small. Poll for a
  // stable box rather than a fixed sleep — the panel mounts late
  // (after the social-config fetch) and a fixed sleep can still
  // catch it mid-animation.
  await waitForStableBox(page, '.login-form')
  await waitForStableBox(page, '.social-panel')
  const layout = (await box(page, '.login-layout')) as Box
  const hero = (await box(page, '.login-hero')) as Box
  const form = (await box(page, '.login-form')) as Box
  const panel = await box(page, '.social-panel')
  const captchaBox = await box(page, '.login-captcha')
  const dims = await page.evaluate(() => ({
    scrollH: document.documentElement.scrollHeight,
    viewportH: window.innerHeight,
    scrollW: document.documentElement.scrollWidth,
    viewportW: window.innerWidth,
  }))
  return {
    layout,
    layoutBg: await style(page, '.login-layout', 'background-color'),
    layoutGap: await style(page, '.login-layout', 'gap'),
    layoutPadding: await style(page, '.login-layout', 'padding'),
    hero,
    heroBg: await style(page, '.login-hero', 'background-color'),
    heroColor: await style(page, '.login-hero', 'color'),
    heroTextAlign: await style(page, '.login-hero', 'text-align'),
    form,
    formBg: await style(page, '.login-form', 'background-color'),
    formRadius: await style(page, '.login-form', 'border-radius'),
    formLogoDisplay: await style(page, '.login-form .login-logo', 'display'),
    captchaH: captchaBox ? captchaBox.height : 0,
    panel,
    panelButtons: await page.locator('.social-panel button').count(),
    ...dims,
  }
}

const VIEWPORTS: { name: string; width: number; height: number; theme: 'dark' | 'light' }[] = [
  { name: 'desktop 1280x800 dark', width: 1280, height: 800, theme: 'dark' },
  { name: 'phone 412x915 dark', width: 412, height: 915, theme: 'dark' },
  { name: 'phone 360x800 dark', width: 360, height: 800, theme: 'dark' },
  { name: 'phone 412x915 light', width: 412, height: 915, theme: 'light' },
  { name: 'phone 360x640 dark (very short)', width: 360, height: 640, theme: 'dark' },
]

test.describe('login parity — AutoDS matches LMP', () => {
  for (const vp of VIEWPORTS) {
    test(`${vp.name}: same layout, hero, form and panel`, async ({ page }) => {
      const autods = await measure(
        page,
        AUTODS,
        { 'autods.lang': 'fa', 'autods.theme.mode': vp.theme },
        { width: vp.width, height: vp.height },
        'autods',
      )
      const lmp = await measure(
        page,
        LMP,
        { 'lmp-lang': 'fa', 'lmp-theme': vp.theme },
        { width: vp.width, height: vp.height },
        'lmp',
      )
      // eslint-disable-next-line no-console
      console.log(`[${vp.name}] autods=${JSON.stringify(autods)} lmp=${JSON.stringify(lmp)}`)

      // The layout is a transparent container in both (no wrapping card).
      expect(autods.layoutBg).toBe('rgba(0, 0, 0, 0)')
      expect(lmp.layoutBg).toBe('rgba(0, 0, 0, 0)')
      expect(autods.layoutGap).toBe(lmp.layoutGap)
      expect(autods.layoutPadding).toBe(lmp.layoutPadding)

      // Hero: bare text on the gradient, white, start-aligned.
      expect(autods.heroBg).toBe('rgba(0, 0, 0, 0)')
      expect(lmp.heroBg).toBe('rgba(0, 0, 0, 0)')
      expect(autods.heroColor).toBe('rgb(255, 255, 255)')
      expect(lmp.heroColor).toBe('rgb(255, 255, 255)')
      expect(autods.heroTextAlign).toBe(lmp.heroTextAlign)
      expect(Math.abs(autods.hero.width - lmp.hero.width)).toBeLessThanOrEqual(16)
      expect(Math.abs(autods.hero.height - lmp.hero.height)).toBeLessThanOrEqual(30)

      // Form: its own 340px glass card (0.72 alpha) in both — 340px
      // on wide viewports, max-width calc(100vw - 32px) on narrow
      // ones (328px at a 360px viewport).
      const expectedFormW = Math.min(340, vp.width - 32)
      expect(autods.form.width).toBeGreaterThanOrEqual(expectedFormW - 2)
      expect(autods.form.width).toBeLessThanOrEqual(expectedFormW + 2)
      expect(lmp.form.width).toBeGreaterThanOrEqual(expectedFormW - 2)
      expect(lmp.form.width).toBeLessThanOrEqual(expectedFormW + 2)
      expect(autods.formBg).toContain('0.72')
      expect(lmp.formBg).toContain('0.72')
      expect(autods.formRadius).toBe(lmp.formRadius)

      // Form height matches once the AutoDS demo captcha block
      // (LMP demo: captcha off) is subtracted.
      const autodsFormNoCaptcha = autods.form.height - autods.captchaH
      expect(Math.abs(autodsFormNoCaptcha - lmp.form.height)).toBeLessThanOrEqual(40)

      // Social panel: same card, beside the form on desktop, below
      // it on phones. Button counts differ by design (AutoDS has no
      // GitHub button; LMP demo has all three).
      expect(autods.panel).not.toBeNull()
      expect(lmp.panel).not.toBeNull()
      expect(autods.panelButtons).toBe(2)
      expect(lmp.panelButtons).toBe(3)
      if (vp.width > 768) {
        expect(Math.abs((autods.panel as Box).width - (lmp.panel as Box).width)).toBeLessThanOrEqual(4)
      } else {
        // Phones: the AutoDS panel is the same width as the form (the
        // intended one-column read): 340px, or max-width
        // calc(100vw - 32px) on narrow viewports (328px at 360px).
        const expectedPanelW = Math.min(340, vp.width - 32)
        expect((autods.panel as Box).width).toBeGreaterThanOrEqual(expectedPanelW - 2)
        expect((autods.panel as Box).width).toBeLessThanOrEqual(expectedPanelW + 2)
        // LMP's panel renders 250px here — a cascade bug in LMP's
        // own Login.css, NOT an AutoDS defect: its base
        // `.social-panel{width:250px}` rule sits AFTER the
        // `@media (max-width:768px)` 340px rule, so the base wins at
        // equal specificity and the mobile rule is dead (verified
        // against the built LMP CSS: computed width 250px). The fix
        // belongs in LMP, not here.
        expect((lmp.panel as Box).width).toBeGreaterThanOrEqual(248)
        expect((lmp.panel as Box).width).toBeLessThanOrEqual(252)
      }

      // No horizontal overflow at any size.
      expect(autods.scrollW).toBeLessThanOrEqual(autods.viewportW)
      expect(lmp.scrollW).toBeLessThanOrEqual(lmp.viewportW)

      if (vp.width <= 768) {
        // Phones: hero capped at 288px (or content-sized on short
        // screens), form logo hidden (duplicate of the hero logo).
        if (vp.height > 780) {
          expect(autods.hero.height).toBeGreaterThanOrEqual(286)
          expect(autods.hero.height).toBeLessThanOrEqual(290)
          expect(lmp.hero.height).toBeGreaterThanOrEqual(286)
          expect(lmp.hero.height).toBeLessThanOrEqual(290)
        }
        // Hero fills the column, capped at 340px: 340px on a 412px
        // viewport, 336px on a 360px one (layout padding 12px each
        // side constrains it).
        const expectedHeroW = Math.min(340, vp.width - 24)
        expect(autods.hero.width).toBeGreaterThanOrEqual(expectedHeroW - 2)
        expect(autods.hero.width).toBeLessThanOrEqual(expectedHeroW + 2)
        expect(lmp.hero.width).toBeGreaterThanOrEqual(expectedHeroW - 2)
        expect(lmp.hero.width).toBeLessThanOrEqual(expectedHeroW + 2)
        expect(autods.formLogoDisplay).toBe('none')
        expect(lmp.formLogoDisplay).toBe('none')
      }
    })
  }
})

test.describe('login parity — demo login still works end to end', () => {
  test('AutoDS demo: pre-filled credentials + captcha solve → dashboard', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.addInitScript(() => {
      window.localStorage.setItem('autods.lang', 'fa')
      window.localStorage.setItem('autods.theme.mode', 'dark')
    })
    await page.goto(AUTODS)
    await expect(page.getByTestId('login-page')).toBeVisible()
    await expect(page.getByTestId('login-username')).toHaveValue('demo@autods.local')
    await expect(page.getByTestId('login-password')).toHaveValue('demo1234')
    await expect(page.getByTestId('login-social-telegram')).toBeVisible()
    await expect(page.getByTestId('login-social-google')).toBeVisible()
    await expect(page.getByTestId('login-social-github')).toHaveCount(0)
    // Demo captcha is custom math: "12 + 5 = ?" / "15 - 7 = ?".
    const question = (await page.getByTestId('login-captcha-question').textContent()) || ''
    const m = question.match(/(\d+)\s*([+-])\s*(\d+)/)
    expect(m).not.toBeNull()
    const answer = m![2] === '+' ? Number(m![1]) + Number(m![3]) : Number(m![1]) - Number(m![3])
    await page.getByTestId('login-captcha-answer').fill(String(answer))
    await page.getByTestId('login-submit').click()
    await expect(page.getByTestId('dashboard-summary')).toBeVisible()
    await expect(page.getByTestId('login-page')).toHaveCount(0)
  })

  test('LMP demo: pre-filled credentials → dashboard', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.addInitScript(() => {
      window.localStorage.setItem('lmp-lang', 'fa')
      window.localStorage.setItem('lmp-theme', 'dark')
    })
    await page.goto(LMP)
    await expect(page.locator('.login-form')).toBeVisible()
    const identifier = page.locator('.login-form input[type="text"]').first()
    const password = page.locator('.login-form input[type="password"]').first()
    await expect(identifier).toHaveValue('demo@demo.com')
    await expect(password).toHaveValue('demo1234')
    await page.locator('.login-form button[type="submit"]').click()
    await page.waitForURL('**#/dashboard')
    await expect(page.locator('.login-form')).toHaveCount(0)
  })
})
