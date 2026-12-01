/**
 * Playwright probe — ApiDocs tabs bug (round 3, item 12; user, 2026-12-01).
 *
 * REPRODUCE-FIRST: on the current code this probe FAILS at phone widths.
 * Root cause (measured 2026-12-01 in the running demo at 412px): the
 * `.docs-page` root has `margin: 0 auto`, and auto inline margins on a
 * grid item cancel the stretch sizing, so the item sizes to its
 * max-content width — the longest unbroken `<pre>` code line (~584px).
 * In RTL the overflow spills LEFT, `.layout-content` has
 * `overflow-x: hidden`, and there is no horizontal scroll path, so the
 * Webhooks tab is half off-screen and the Guides tab is fully
 * off-screen (x=-128) — the user cannot tap them at all. Desktop is
 * unaffected (the track is wider than the max-content width), which is
 * why the jsdom Vitest suite and the desktop probe never caught it.
 * Playwright's click() masks it too (it scrolls the element into view),
 * so this probe asserts the tabs' bounding boxes are inside the
 * viewport instead of merely clicking them.
 *
 * Run against a probe build from frontend/:
 *   VITE_BASE=/AutoDS/ VITE_DEMO_MODE=true npx vite build --outDir /tmp/autods-tabs-probe/AutoDS
 *   python3 -m http.server 4173 --directory /tmp/autods-tabs-probe &
 *   npx playwright test e2e/api-docs-tabs.probe.spec.ts
 *
 * playwright.config.ts pins workers: 1 — do not raise it.
 */
import { test, expect } from '@playwright/test'

const base = process.env.PLAYWRIGHT_BASE_URL ?? 'http://127.0.0.1:4173'

async function gotoDocs(page: import('@playwright/test').Page) {
  await page.addInitScript(() => {
    window.localStorage.setItem('autods.token', 'probe-token')
    window.localStorage.setItem(
      'autods.user',
      JSON.stringify({ username: 'demo', email: 'demo@autods.local', role: 'super_admin' }),
    )
  })
  await page.goto(base + '/AutoDS/#/api-docs')
  await expect(page.getByTestId('api-docs-page')).toBeVisible()
}

/** Every tab button must sit fully inside the viewport (not clipped off
 * the left edge in RTL) on every tab, so a finger can actually tap it. */
async function expectAllTabsInViewport(page: import('@playwright/test').Page) {
  const vw = page.viewportSize()!.width
  const pageBox = await page.getByTestId('api-docs-page').boundingBox()
  expect(pageBox, 'docs page must fit the viewport width').not.toBeNull()
  expect(pageBox!.width).toBeLessThanOrEqual(vw + 1)
  expect(pageBox!.x).toBeGreaterThanOrEqual(-1)
  for (const tab of ['auth', 'endpoints', 'samples', 'webhooks', 'guides'] as const) {
    const box = await page.getByTestId(`api-docs-tab-${tab}`).boundingBox()
    expect(box, `tab ${tab} must have a box`).not.toBeNull()
    expect(box!.x, `tab ${tab} must not start off-screen left`).toBeGreaterThanOrEqual(0)
    expect(box!.x + box!.width, `tab ${tab} must not run off-screen right`).toBeLessThanOrEqual(vw + 1)
  }
}

test.describe('api docs tabs @ phone 412px', () => {
  test.use({ viewport: { width: 412, height: 915 } })

  test('all five tabs are inside the viewport and switch on every tab', async ({ page }) => {
    await gotoDocs(page)
    // The bug bites on the default (auth) tab already: its login sample
    // is the longest <pre> line, so the page blows out to ~584px.
    await expectAllTabsInViewport(page)
    for (const tab of ['endpoints', 'samples', 'webhooks', 'guides', 'auth'] as const) {
      await page.getByTestId(`api-docs-tab-${tab}`).click()
      await expect(page.getByTestId(`api-docs-${tab}`)).toBeVisible()
      await expectAllTabsInViewport(page)
    }
  })
})

test.describe('api docs tabs @ phone 360px', () => {
  test.use({ viewport: { width: 360, height: 800 } })

  test('all five tabs are inside the viewport and switch on every tab', async ({ page }) => {
    await gotoDocs(page)
    await expectAllTabsInViewport(page)
    for (const tab of ['endpoints', 'samples', 'webhooks', 'guides', 'auth'] as const) {
      await page.getByTestId(`api-docs-tab-${tab}`).click()
      await expect(page.getByTestId(`api-docs-${tab}`)).toBeVisible()
      await expectAllTabsInViewport(page)
    }
  })
})

test.describe('api docs tabs @ desktop', () => {
  test.use({ viewport: { width: 1280, height: 800 } })

  test('all five tabs are inside the viewport and switch', async ({ page }) => {
    await gotoDocs(page)
    await expectAllTabsInViewport(page)
    for (const tab of ['endpoints', 'samples', 'webhooks', 'guides', 'auth'] as const) {
      await page.getByTestId(`api-docs-tab-${tab}`).click()
      await expect(page.getByTestId(`api-docs-${tab}`)).toBeVisible()
      await expectAllTabsInViewport(page)
    }
  })
})
