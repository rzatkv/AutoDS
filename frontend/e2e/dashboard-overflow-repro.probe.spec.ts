/**
 * Playwright probe — AutoDS demo dashboard overflow repro (user report
 * 2026-12-02 ~09:50 Tehran): (1) half the dashboard widgets stick out
 * of the page; (2) the resize/customize control has disappeared.
 *
 * Reproduce-first: each scenario logs exact measurements (viewport,
 * per-widget right edge vs viewport, handle visibility) and then
 * asserts no horizontal overflow. Scenarios:
 *   fresh 1280 / fresh 412 — clean layout, desktop + phone
 *   span2 412 / span2 1280 — 3 widgets persisted at span 2
 *   legacy 1280 / legacy 412 — 3 widgets with PIXEL widths stored by
 *     the pre-round-3 demo build (w: 472/520/460), the stale-layout
 *     suspect: readStoredLayout applies them raw as `span <px>`.
 *   resize drag 1280 — control: the corner handle still resizes.
 *
 * Run from frontend/:
 *   VITE_BASE=/AutoDS/ VITE_DEMO_MODE=true npx vite build --outDir /tmp/autods-overflow/AutoDS
 *   python3 -m http.server 4173 --bind 127.0.0.1 --directory /tmp/autods-overflow &
 *   PLAYWRIGHT_BASE_URL=http://127.0.0.1:4173/AutoDS npx playwright test e2e/dashboard-overflow-repro.probe.spec.ts
 */
import { test, expect } from '@playwright/test'
import type { Page } from '@playwright/test'

const base = process.env.PLAYWRIGHT_BASE_URL ?? 'http://127.0.0.1:4173/AutoDS'
const ORDER = [
  'service-status', 'recent-customers', 'high-usage',
  'active-devices', 'last-packages', 'hourly-traffic',
]

type LayoutSeed = {
  order: string[]
  sizes: Record<string, { w?: number; h?: number }>
  collapsed: Record<string, boolean>
}

function freshLayout(): LayoutSeed {
  return { order: [...ORDER], sizes: {}, collapsed: {} }
}

function span2Layout(): LayoutSeed {
  return {
    order: [...ORDER],
    sizes: {
      'service-status': { w: 2 },
      'high-usage': { w: 2 },
      'hourly-traffic': { w: 2 },
    },
    collapsed: {},
  }
}

function legacyLayout(): LayoutSeed {
  // Pixel widths the pre-round-3 demo stored (old frontend sent w: px).
  return {
    order: [...ORDER],
    sizes: {
      'service-status': { w: 472, h: 300 },
      'high-usage': { w: 520, h: 300 },
      'hourly-traffic': { w: 460, h: 300 },
    },
    collapsed: {},
  }
}

async function seed(page: Page, layout: LayoutSeed | null, lang = 'fa') {
  await page.addInitScript(({ layout, lang }) => {
    window.localStorage.setItem('autods.token', 'probe-token')
    window.localStorage.setItem(
      'autods.user',
      JSON.stringify({ username: 'demo', email: 'demo@autods.local', role: 'super_admin' }),
    )
    window.localStorage.setItem('autods.lang', lang)
    if (layout) {
      window.localStorage.setItem('autods.dashboard.layout', JSON.stringify(layout))
    } else {
      window.localStorage.removeItem('autods.dashboard.layout')
    }
  }, { layout, lang })
}

async function openDashboard(page: Page) {
  await page.goto(base + '/#/dashboard')
  await page.evaluate(() => document.fonts.ready)
  await expect(page.getByTestId('dashboard-widgets')).toBeVisible()
  await page.waitForTimeout(300)
}

type WidgetMeasure = {
  id: string
  left: number
  right: number
  width: number
  gridColumn: string
  overBy: number
  // RTL: overflow runs LEFT, so a widget wedged by a huge span has
  // its right edge in view while its left edge is thousands of px
  // off-screen — overBy alone is blind to it. overLeft catches it.
  overLeft: number
  handle: {
    present: boolean
    box: { x: number; y: number; width: number; height: number } | null
    visible: boolean
    inViewport: boolean
    topmostAtCenter: string | null
    opacity: string
    display: string
  } | null
}

async function measure(page: Page): Promise<{
  innerWidth: number
  docScrollWidth: number
  contentScrollWidth: number
  contentClientWidth: number
  widgets: WidgetMeasure[]
}> {
  return page.evaluate(() => {
    const content = document.querySelector('.layout-content') as HTMLElement | null
    const widgets: WidgetMeasure[] = Array.from(
      document.querySelectorAll('.dashboard-widgets > .widget-shell'),
    ).map((el) => {
      const r = el.getBoundingClientRect()
      const id = (el.getAttribute('data-testid') ?? '').replace(/^widget-/, '')
      const handleEl = el.querySelector('.widget-resize-handle') as HTMLElement | null
      let handle: WidgetMeasure['handle'] = null
      if (handleEl) {
        const hb = handleEl.getBoundingClientRect()
        const cs = getComputedStyle(handleEl)
        const cx = hb.x + hb.width / 2
        const cy = hb.y + hb.height / 2
        const top = document.elementFromPoint(cx, cy) as HTMLElement | null
        handle = {
          present: true,
          box: { x: Math.round(hb.x), y: Math.round(hb.y), width: Math.round(hb.width), height: Math.round(hb.height) },
          visible: cs.display !== 'none' && cs.visibility !== 'hidden' && parseFloat(cs.opacity) > 0 && hb.width > 0 && hb.height > 0,
          inViewport: hb.x >= 0 && hb.y >= 0 && hb.x + hb.width <= window.innerWidth && hb.y + hb.height <= window.innerHeight,
          topmostAtCenter: top
            ? `${top.tagName.toLowerCase()}.${(top.getAttribute('class') ?? '').split(' ')[0]}#${top.getAttribute('data-testid') ?? ''}`
            : null,
          opacity: cs.opacity,
          display: cs.display,
        }
      } else {
        handle = { present: false, box: null, visible: false, inViewport: false, topmostAtCenter: null, opacity: '', display: '' }
      }
      return {
        id,
        left: Math.round(r.left),
        right: Math.round(r.right),
        width: Math.round(r.width),
        gridColumn: (el as HTMLElement).style.gridColumn || '(none)',
        overBy: Math.max(0, Math.round(r.right - window.innerWidth)),
        overLeft: Math.max(0, Math.round(-r.left)),
        handle,
      }
    })
    return {
      innerWidth: window.innerWidth,
      docScrollWidth: document.documentElement.scrollWidth,
      contentScrollWidth: content?.scrollWidth ?? -1,
      contentClientWidth: content?.clientWidth ?? -1,
      widgets,
    }
  })
}

function logScenario(name: string, m: Awaited<ReturnType<typeof measure>>) {
  console.log(`\n=== ${name} ===`)
  console.log(`viewport=${m.innerWidth} docScrollWidth=${m.docScrollWidth} contentScroll=${m.contentScrollWidth} contentClient=${m.contentClientWidth}`)
  for (const w of m.widgets) {
    const h = w.handle
    console.log(
      `  ${w.id}: left=${w.left} right=${w.right} w=${w.width} gridColumn=${w.gridColumn} OVER_BY=${w.overBy}px OVER_LEFT=${w.overLeft}px` +
      (h ? ` | handle present=${h.present} visible=${h.visible} inViewport=${h.inViewport} box=${JSON.stringify(h.box)} opacity=${h.opacity} topmost=${h.topmostAtCenter}` : ' | NO HANDLE'),
    )
  }
}

async function runScenario(page: Page, name: string, viewport: { width: number; height: number }, layout: LayoutSeed | null) {
  await page.setViewportSize(viewport)
  await seed(page, layout)
  await openDashboard(page)
  const m = await measure(page)
  logScenario(name, m)
  return m
}

test.describe('dashboard overflow repro (user report 2026-12-02)', () => {
  test('fresh layout 1280', async ({ page }) => {
    const m = await runScenario(page, 'fresh 1280', { width: 1280, height: 800 }, null)
    expect(m.docScrollWidth).toBeLessThanOrEqual(m.innerWidth)
    expect(m.contentScrollWidth).toBeLessThanOrEqual(m.contentClientWidth)
    for (const w of m.widgets) {
      expect(w.overBy).toBe(0)
      expect(w.overLeft).toBe(0)
      expect(w.handle?.present).toBe(true)
      expect(w.handle?.visible).toBe(true)
    }
    expect(m.widgets[0].handle?.inViewport).toBe(true)
  })

  test('fresh layout 412', async ({ page }) => {
    const m = await runScenario(page, 'fresh 412', { width: 412, height: 900 }, null)
    expect(m.docScrollWidth).toBeLessThanOrEqual(m.innerWidth)
    expect(m.contentScrollWidth).toBeLessThanOrEqual(m.contentClientWidth)
    for (const w of m.widgets) {
      expect(w.overBy).toBe(0)
      expect(w.overLeft).toBe(0)
      expect(w.handle?.present).toBe(true)
      expect(w.handle?.visible).toBe(true)
    }
    expect(m.widgets[0].handle?.inViewport).toBe(true)
  })

  test('span-2 layout 412', async ({ page }) => {
    const m = await runScenario(page, 'span2 412', { width: 412, height: 900 }, span2Layout())
    expect(m.docScrollWidth).toBeLessThanOrEqual(m.innerWidth)
    expect(m.contentScrollWidth).toBeLessThanOrEqual(m.contentClientWidth)
    for (const w of m.widgets) {
      expect(w.overBy).toBe(0)
      expect(w.overLeft).toBe(0)
    }
  })

  test('span-2 layout 1280', async ({ page }) => {
    const m = await runScenario(page, 'span2 1280', { width: 1280, height: 800 }, span2Layout())
    expect(m.docScrollWidth).toBeLessThanOrEqual(m.innerWidth)
    expect(m.contentScrollWidth).toBeLessThanOrEqual(m.contentClientWidth)
    for (const w of m.widgets) {
      expect(w.overBy).toBe(0)
      expect(w.overLeft).toBe(0)
    }
  })

  test('legacy pixel-width layout 1280', async ({ page }) => {
    const m = await runScenario(page, 'legacy 1280', { width: 1280, height: 800 }, legacyLayout())
    // The stale layout must self-heal on load: every widget fits, the
    // stored value is normalized (w: 1, no pixel widths left).
    expect(m.docScrollWidth).toBeLessThanOrEqual(m.innerWidth)
    expect(m.contentScrollWidth).toBeLessThanOrEqual(m.contentClientWidth)
    for (const w of m.widgets) {
      expect(w.overBy).toBe(0)
      expect(w.overLeft).toBe(0)
      expect(w.handle?.present).toBe(true)
      expect(w.handle?.visible).toBe(true)
    }
    expect(m.widgets[0].handle?.inViewport).toBe(true)
    const stored = await page.evaluate(() =>
      JSON.parse(window.localStorage.getItem('autods.dashboard.layout') ?? '{}'),
    )
    expect(stored.sizes['service-status'].w).toBe(1)
    expect(stored.sizes['high-usage'].w).toBe(1)
    expect(stored.sizes['hourly-traffic'].w).toBe(1)
  })

  test('legacy pixel-width layout 412', async ({ page }) => {
    const m = await runScenario(page, 'legacy 412', { width: 412, height: 900 }, legacyLayout())
    expect(m.docScrollWidth).toBeLessThanOrEqual(m.innerWidth)
    expect(m.contentScrollWidth).toBeLessThanOrEqual(m.contentClientWidth)
    for (const w of m.widgets) {
      expect(w.overBy).toBe(0)
      expect(w.overLeft).toBe(0)
      expect(w.handle?.present).toBe(true)
      expect(w.handle?.visible).toBe(true)
    }
    expect(m.widgets[0].handle?.inViewport).toBe(true)
    const stored = await page.evaluate(() =>
      JSON.parse(window.localStorage.getItem('autods.dashboard.layout') ?? '{}'),
    )
    expect(stored.sizes['service-status'].w).toBe(1)
    expect(stored.sizes['high-usage'].w).toBe(1)
    expect(stored.sizes['hourly-traffic'].w).toBe(1)
  })

  test('resize drag still resizes (control, 1280)', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await seed(page, null)
    await openDashboard(page)
    const shell = page.getByTestId('widget-service-status')
    const before = await shell.boundingBox()
    expect(before).not.toBeNull()
    const handle = page.getByTestId('widget-resize-service-status')
    await handle.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }))
    await page.waitForTimeout(100)
    const hb = await handle.boundingBox()
    expect(hb).not.toBeNull()
    await page.mouse.move(hb!.x + hb!.width / 2, hb!.y + hb!.height / 2)
    await page.mouse.down()
    await page.mouse.move(hb!.x + hb!.width / 2 + 180, hb!.y + hb!.height / 2 + 60, { steps: 12 })
    await page.mouse.up()
    const after = await shell.boundingBox()
    expect(after).not.toBeNull()
    console.log(`\n=== resize control ===\n  before w=${before!.width} h=${before!.height} -> after w=${after!.width} h=${after!.height}`)
    expect(after!.width).toBeGreaterThan(before!.width + 40)
    expect(after!.height).toBeGreaterThan(before!.height + 20)
  })
})
