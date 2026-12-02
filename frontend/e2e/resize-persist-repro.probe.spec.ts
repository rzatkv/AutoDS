/**
 * Playwright probe — AutoDS demo dashboard widget resize persistence
 * (live defect found by the browser check 2026-12-02): dragging a
 * widget's resize handle changes its size, but the widget returns to
 * its original width within ~30s, apparently reset by the live-data
 * refresh. The overflow fix itself held live (0px overflow).
 *
 * Reproduce-first: measure width/height + stored layout at pointerup,
 * +10s, +35s (past several 5s live ticks) and after reload, for a
 * NARROWER drag (the live-check scenario: 424 -> ~230px) and a WIDER
 * drag (the control: span 1 -> 2). The measurements pin down WHERE
 * the revert happens — at pointerup (span quantisation), on a tick,
 * or on reload — before any fix is attempted.
 *
 * Run from frontend/:
 *   VITE_BASE=/AutoDS/ VITE_DEMO_MODE=true npx vite build --outDir /tmp/autods-resize-persist/AutoDS
 *   python3 -m http.server 4173 --bind 127.0.0.1 --directory /tmp/autods-resize-persist &
 *   PLAYWRIGHT_BASE_URL=http://127.0.0.1:4173/AutoDS npx playwright test e2e/resize-persist-repro.probe.spec.ts
 */
import { test, expect } from '@playwright/test'
import type { Page } from '@playwright/test'

const base = process.env.PLAYWRIGHT_BASE_URL ?? 'http://127.0.0.1:4173/AutoDS'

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

async function clearLayout(page: Page) {
  await page.goto(base + '/')
  await page.evaluate(() => window.localStorage.removeItem('autods.dashboard.layout'))
  await openDashboard(page)
}

async function centeredHandleBox(page: Page, testId: string) {
  const handle = page.getByTestId(testId)
  await handle.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }))
  await page.waitForTimeout(100)
  const box = await handle.boundingBox()
  expect(box).not.toBeNull()
  return { handle, box: box! }
}

type Snap = {
  w: number
  h: number
  gridColumn: string
  inlineHeight: string
  stored: string
}

async function snap(page: Page, id: string): Promise<Snap> {
  const shell = page.getByTestId(`widget-${id}`)
  const box = await shell.boundingBox()
  const styles = await shell.evaluate((el) => {
    const s = el as HTMLElement
    return { gridColumn: s.style.gridColumn, inlineHeight: s.style.height }
  })
  const stored = await page.evaluate(
    () => window.localStorage.getItem('autods.dashboard.layout') ?? '(none)',
  )
  return {
    w: Math.round(box?.width ?? -1),
    h: Math.round(box?.height ?? -1),
    gridColumn: styles.gridColumn || '(none)',
    inlineHeight: styles.inlineHeight || '(none)',
    stored,
  }
}

function log(tag: string, s: Snap) {
  console.log(
    `  [${tag}] w=${s.w} h=${s.h} gridColumn=${s.gridColumn} inlineH=${s.inlineHeight}\n    stored=${s.stored}`,
  )
}

async function dragResize(page: Page, id: string, dx: number, dy: number) {
  const { box: hb } = await centeredHandleBox(page, `widget-resize-${id}`)
  const startX = hb.x + hb.width / 2
  const startY = hb.y + hb.height / 2
  await page.mouse.move(startX, startY)
  await page.mouse.down()
  await page.mouse.move(startX + dx, startY + dy, { steps: 12 })
  await page.mouse.up()
}

test.describe('resize persistence repro (live defect 2026-12-02)', () => {
  test('1919px: narrower drag — where does it revert?', async ({ page }) => {
    test.setTimeout(180_000)
    await page.setViewportSize({ width: 1919, height: 1000 })
    await clearLayout(page)
    const before = await snap(page, 'service-status')
    log('before', before)
    // Live-check scenario: drag narrower, ~424 -> ~230px live feedback.
    await dragResize(page, 'service-status', -190, 40)
    await page.waitForTimeout(500)
    const atUp = await snap(page, 'service-status')
    log('pointerup+0.5s', atUp)
    await page.waitForTimeout(9500)
    const at10 = await snap(page, 'service-status')
    log('+10s', at10)
    await page.waitForTimeout(25000)
    const at35 = await snap(page, 'service-status')
    log('+35s', at35)
    await page.reload()
    await openDashboard(page)
    const afterReload = await snap(page, 'service-status')
    log('after reload', afterReload)
    // Desired behaviour (fails while the bug lives): the dragged size
    // sticks — width stays narrower than before, height stays grown.
    expect(at35.w, 'width at +35s should stay below the pre-drag width').toBeLessThan(before.w - 20)
    expect(at35.h, 'height at +35s should stay above the pre-drag height').toBeGreaterThan(before.h + 10)
    expect(afterReload.w, 'width after reload should stay below the pre-drag width').toBeLessThan(before.w - 20)
    expect(afterReload.h, 'height after reload should stay above the pre-drag height').toBeGreaterThan(before.h + 10)
  })

  test('1919px: wider drag (control) — does it stick across ticks?', async ({ page }) => {
    test.setTimeout(180_000)
    await page.setViewportSize({ width: 1919, height: 1000 })
    await clearLayout(page)
    const before = await snap(page, 'service-status')
    log('before', before)
    await dragResize(page, 'service-status', 180, 60)
    await page.waitForTimeout(500)
    const atUp = await snap(page, 'service-status')
    log('pointerup+0.5s', atUp)
    await page.waitForTimeout(35000)
    const at35 = await snap(page, 'service-status')
    log('+35s', at35)
    await page.reload()
    await openDashboard(page)
    const afterReload = await snap(page, 'service-status')
    log('after reload', afterReload)
    expect(at35.w, 'width at +35s should stay wider than before').toBeGreaterThan(before.w + 40)
    expect(at35.h, 'height at +35s should stay taller than before').toBeGreaterThan(before.h + 20)
    expect(afterReload.w, 'width after reload should stay wider than before').toBeGreaterThan(before.w + 40)
    expect(afterReload.h, 'height after reload should stay taller than before').toBeGreaterThan(before.h + 20)
  })

  test('1280px: narrower drag + ticks + reload', async ({ page }) => {
    test.setTimeout(180_000)
    await page.setViewportSize({ width: 1280, height: 900 })
    await clearLayout(page)
    const before = await snap(page, 'service-status')
    log('before', before)
    await dragResize(page, 'service-status', -150, 40)
    await page.waitForTimeout(500)
    const atUp = await snap(page, 'service-status')
    log('pointerup+0.5s', atUp)
    await page.waitForTimeout(35000)
    const at35 = await snap(page, 'service-status')
    log('+35s', at35)
    await page.reload()
    await openDashboard(page)
    const afterReload = await snap(page, 'service-status')
    log('after reload', afterReload)
    expect(at35.w, 'width at +35s should stay below the pre-drag width').toBeLessThan(before.w - 20)
    expect(afterReload.w, 'width after reload should stay below the pre-drag width').toBeLessThan(before.w - 20)
  })

  test('412px: height drag + ticks + reload', async ({ page }) => {
    test.setTimeout(180_000)
    await page.setViewportSize({ width: 412, height: 900 })
    await clearLayout(page)
    const before = await snap(page, 'service-status')
    log('before', before)
    await dragResize(page, 'service-status', 0, 80)
    await page.waitForTimeout(500)
    const atUp = await snap(page, 'service-status')
    log('pointerup+0.5s', atUp)
    await page.waitForTimeout(35000)
    const at35 = await snap(page, 'service-status')
    log('+35s', at35)
    await page.reload()
    await openDashboard(page)
    const afterReload = await snap(page, 'service-status')
    log('after reload', afterReload)
    expect(at35.h, 'height at +35s should stay taller than before').toBeGreaterThan(before.h + 20)
    expect(afterReload.h, 'height after reload should stay taller than before').toBeGreaterThan(before.h + 20)
  })

  test('412px: stored wide pw caps at the track, no overflow', async ({ page }) => {
    test.setTimeout(120_000)
    await page.setViewportSize({ width: 412, height: 900 })
    await page.goto(base + '/')
    await page.evaluate(() => {
      window.localStorage.setItem('autods.dashboard.layout', JSON.stringify({
        order: ['service-status', 'recent-customers', 'high-usage', 'active-devices', 'last-packages', 'hourly-traffic'],
        sizes: { 'service-status': { w: 2, h: 500, pw: 800 } },
        collapsed: {},
      }))
    })
    await openDashboard(page)
    const shell = page.getByTestId('widget-service-status')
    const box = await shell.boundingBox()
    expect(box).not.toBeNull()
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    console.log(`  [412px wide pw] widget w=${Math.round(box!.width)} page overflow=${overflow}px`)
    // max-width: 100% caps the 800px stored width at the ~388px track.
    expect(box!.width).toBeLessThanOrEqual(412)
    expect(overflow, 'no horizontal page overflow from the stored pw').toBe(0)
    // The stored pw survives the load untouched (still 800 in storage).
    const stored = await page.evaluate(
      () => JSON.parse(window.localStorage.getItem('autods.dashboard.layout') ?? '{}').sizes['service-status'],
    )
    expect(stored.pw).toBe(800)
  })
})
