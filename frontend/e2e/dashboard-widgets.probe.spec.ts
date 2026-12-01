/**
 * Playwright probe — worker K (AutoDS round 3, item 6, 2026-12-01).
 *
 * Dashboard widgets: collapse / drag-reorder / mouse resize, each
 * persisted per admin across reload. Written reproduce-first: it must
 * FAIL on the current code for every behavior that is broken, then go
 * green after the fix. Each behavior is verified in the real browser
 * with real pointer events (dragAndDrop dispatches HTML5 drag events;
 * resize uses page.mouse), on desktop and at 412px.
 *
 * Run against the probe build (NOT the real dist), from frontend/:
 *
 *   VITE_BASE=/AutoDS/ VITE_DEMO_MODE=true npx vite build --outDir /tmp/autods-round3k/AutoDS
 *   python3 -m http.server 4173 --bind 127.0.0.1 --directory /tmp/autods-round3k &
 *   PLAYWRIGHT_BASE_URL=http://127.0.0.1:4173/AutoDS npx playwright test e2e/dashboard-widgets.probe.spec.ts
 *
 * Demo mode auto-authenticates as the demo admin; the demo mock stores
 * the layout in module state + localStorage (mockGet PUT
 * /dashboard/layout). playwright.config.ts pins workers: 1.
 */
import { test, expect } from '@playwright/test'
import type { Page } from '@playwright/test'

const base = process.env.PLAYWRIGHT_BASE_URL ?? 'http://127.0.0.1:4173'

/** Same session seed as the other probes: demo admin token + user. */
async function seedSession(page: Page) {
  await page.addInitScript(() => {
    window.localStorage.setItem('autods.token', 'probe-token')
    window.localStorage.setItem(
      'autods.user',
      JSON.stringify({ username: 'demo', email: 'demo@autods.local', role: 'super_admin' }),
    )
    window.localStorage.setItem('autods.lang', 'en')
  })
}

test.beforeEach(async ({ page }) => {
  await seedSession(page)
})

async function openDashboard(page: Page) {
  await page.goto(base + '/#/dashboard')
  await page.evaluate(() => document.fonts.ready)
  await expect(page.getByTestId('dashboard-widgets')).toBeVisible()
}

/** Widget ids in DOM order. */
async function widgetOrder(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    Array.from(document.querySelectorAll('.dashboard-widgets > .widget-shell')).map(
      (el) => (el.getAttribute('data-testid') ?? '').replace(/^widget-/, ''),
    ),
  )
}

/** Clear the stored layout, then (re)open the dashboard fresh: the
 * clear must run on a loaded origin — about:blank denies localStorage. */
async function clearLayout(page: Page) {
  await page.goto(base + '/')
  await page.evaluate(() => window.localStorage.removeItem('autods.dashboard.layout'))
  await openDashboard(page)
}

/** Scroll a widget handle to the middle of the viewport and return its
 * fresh box: the app scrolls an inner container (window.scrollY stays
 * 0), and scrollIntoViewIfNeeded parks the handle at the viewport's
 * bottom edge — under the fixed mobile bottom nav at 412px — so
 * center it instantly instead, then re-measure. */
async function centeredHandleBox(page: Page, testId: string) {
  const handle = page.getByTestId(testId)
  await handle.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }))
  await page.waitForTimeout(100)
  const box = await handle.boundingBox()
  expect(box).not.toBeNull()
  return { handle, box: box! }
}

test.describe('dashboard widgets: collapse / reorder / resize (round 3 item 6)', () => {
  test('collapse: body hides on click and stays collapsed after reload', async ({ page }) => {
    await clearLayout(page)
    const shell = page.getByTestId('widget-high-usage')
    await expect(shell.locator('.widget-shell-body')).toBeVisible()
    await page.getByTestId('widget-collapse-high-usage').click()
    await expect(shell.locator('.widget-shell-body')).toHaveCount(0)
    await expect(page.getByTestId('widget-collapse-high-usage')).toHaveAttribute('aria-expanded', 'false')
    await page.reload()
    await openDashboard(page)
    await expect(page.getByTestId('widget-high-usage').locator('.widget-shell-body')).toHaveCount(0)
    await expect(page.getByTestId('widget-collapse-high-usage')).toHaveAttribute('aria-expanded', 'false')
  })

  test('drag reorder: grip drag moves the widget and the order survives reload', async ({ page }) => {
    await clearLayout(page)
    const before = await widgetOrder(page)
    expect(before).toEqual([
      'service-status', 'recent-customers', 'high-usage',
      'active-devices', 'last-packages', 'hourly-traffic',
    ])
    // Drag the first widget onto the third: it must land before it.
    await page.dragAndDrop(
      '[data-testid="widget-drag-service-status"]',
      '[data-testid="widget-high-usage"]',
    )
    await expect.poll(() => widgetOrder(page)).toEqual([
      'recent-customers', 'service-status', 'high-usage',
      'active-devices', 'last-packages', 'hourly-traffic',
    ])
    await page.reload()
    await openDashboard(page)
    await expect.poll(() => widgetOrder(page)).toEqual([
      'recent-customers', 'service-status', 'high-usage',
      'active-devices', 'last-packages', 'hourly-traffic',
    ])
  })

  test('resize: corner-handle mouse drag changes the size and it survives reload', async ({ page }) => {
    await clearLayout(page)
    const shell = page.getByTestId('widget-service-status')
    const before = await shell.boundingBox()
    expect(before).not.toBeNull()
    const { box: hb } = await centeredHandleBox(page, 'widget-resize-service-status')
    const startX = hb.x + hb.width / 2
    const startY = hb.y + hb.height / 2
    await page.mouse.move(startX, startY)
    await page.mouse.down()
    // +180px right clears the 1.1-column span threshold (span 1 -> 2),
    // +60px down grows the pixel height.
    await page.mouse.move(startX + 180, startY + 60, { steps: 12 })
    await page.mouse.up()
    const after = await shell.boundingBox()
    expect(after).not.toBeNull()
    // Width must grow by roughly the drag delta (grid track may cap it,
    // so require at least +40px, not the full +120).
    expect(after!.width).toBeGreaterThan(before!.width + 40)
    expect(after!.height).toBeGreaterThan(before!.height + 20)
    await page.reload()
    await openDashboard(page)
    const persisted = await page.getByTestId('widget-service-status').boundingBox()
    expect(persisted).not.toBeNull()
    expect(persisted!.width).toBeGreaterThan(before!.width + 40)
    expect(persisted!.height).toBeGreaterThan(before!.height + 20)
  })

  test('412px: collapse + drag reorder + resize all work', async ({ page }) => {
    await page.setViewportSize({ width: 412, height: 900 })
    await clearLayout(page)
    // Collapse on mobile.
    await page.getByTestId('widget-collapse-recent-customers').click()
    await expect(page.getByTestId('widget-recent-customers').locator('.widget-shell-body')).toHaveCount(0)
    // Reorder on mobile.
    await page.dragAndDrop(
      '[data-testid="widget-drag-hourly-traffic"]',
      '[data-testid="widget-service-status"]',
    )
    await expect.poll(() => widgetOrder(page)).toEqual([
      'hourly-traffic', 'service-status', 'recent-customers', 'high-usage',
      'active-devices', 'last-packages',
    ])
    // Resize on mobile: the handle must be reachable and change height.
    const shell = page.getByTestId('widget-service-status')
    const before = await shell.boundingBox()
    expect(before).not.toBeNull()
    const { box: hb } = await centeredHandleBox(page, 'widget-resize-service-status')
    await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2)
    await page.mouse.down()
    await page.mouse.move(hb.x + hb.width / 2, hb.y + 80, { steps: 10 })
    await page.mouse.up()
    const after = await shell.boundingBox()
    expect(after).not.toBeNull()
    expect(after!.height).toBeGreaterThan(before!.height + 20)
    // Single-column grid: the width stays span 1 even after the drag.
    await expect.poll(async () =>
      page.getByTestId('widget-service-status').evaluate((el) => (el as HTMLElement).style.gridColumn),
    ).toBe('span 1')
    // Everything persists across reload on mobile too.
    await page.reload()
    await openDashboard(page)
    await expect(page.getByTestId('widget-recent-customers').locator('.widget-shell-body')).toHaveCount(0)
    await expect.poll(() => widgetOrder(page)).toEqual([
      'hourly-traffic', 'service-status', 'recent-customers', 'high-usage',
      'active-devices', 'last-packages',
    ])
    const persisted = await page.getByTestId('widget-service-status').boundingBox()
    expect(persisted!.height).toBeGreaterThan(before!.height + 20)
    expect(await page.getByTestId('widget-service-status').evaluate((el) => (el as HTMLElement).style.gridColumn)).toBe('span 1')
  })
})
