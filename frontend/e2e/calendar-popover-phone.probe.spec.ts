/**
 * Playwright probe — header calendar popover on phone (round 3, item 15;
 * user report, 2026-12-01 ~11:17).
 *
 * REPRODUCE-FIRST: on the current code this probe FAILS at short phone
 * viewports (412x640 and 360x640). The symptom: the date-converter
 * section at the bottom of the popover is NOT visible — the converter
 * button sits at y≈628 while the viewport is only 640 tall, and the
 * panel's height cap is a fixed `max-height: 80vh` in CSS, which does
 * not account for the panel's top offset (button bottom + 8px) or the
 * mobile browser chrome (vh is the large viewport), so the panel's
 * bottom — converter, results, back-to-today — extends past the visible
 * viewport. The panel is scrollable in desktop Chromium emulation, but
 * the user reports it cannot be scrolled on their phone, so the fix
 * must make the converter reachable WITHOUT scrolling at these heights
 * (compact phone layout + a max-height clamped to the visible
 * viewport), with internal scrolling kept as the fallback for taller
 * content (occasions, converter results).
 *
 * Run against a probe build from frontend/:
 *   VITE_BASE=/AutoDS/ VITE_DEMO_MODE=true npx vite build --outDir /tmp/autods-cal-probe/AutoDS
 *   python3 -m http.server 4173 --directory /tmp/autods-cal-probe &
 *   npx playwright test e2e/calendar-popover-phone.probe.spec.ts
 *
 * playwright.config.ts pins workers: 1 — do not raise it.
 */
import { test, expect } from '@playwright/test'

const base = process.env.PLAYWRIGHT_BASE_URL ?? 'http://127.0.0.1:4173'

async function openPopover(page: import('@playwright/test').Page) {
  await page.addInitScript(() => {
    window.localStorage.setItem('autods.token', 'probe-token')
    window.localStorage.setItem(
      'autods.user',
      JSON.stringify({ username: 'demo', email: 'demo@autods.local', role: 'super_admin' }),
    )
  })
  await page.goto(base + '/AutoDS/#/dashboard')
  await page.getByTestId('calendar-button').click()
  await expect(page.getByTestId('calendar-popover')).toBeVisible()
}

async function expectInViewport(
  page: import('@playwright/test').Page,
  testId: string,
  label: string,
) {
  const vh = page.viewportSize()!.height
  const box = await page.getByTestId(testId).boundingBox()
  expect(box, `${label} must have a box`).not.toBeNull()
  expect(box!.y, `${label} must not start above the viewport`).toBeGreaterThanOrEqual(0)
  expect(box!.y + box!.height, `${label} must be visible without scrolling`).toBeLessThanOrEqual(vh + 1)
}

test.describe('calendar popover on phone', () => {
  test('412px wide, 640px tall: converter reachable, conversion works, back-to-today works', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 412, height: 640 })
    await openPopover(page)
    // Today, as opened (before any conversion moves the grid).
    const todayTitle = await page.getByTestId('calendar-title').textContent()
    const todaySelected = await page.locator('.cal-day.selected').getAttribute('data-testid')
    // The panel itself must end inside the viewport (not spill past it).
    const panelBox = await page.getByTestId('calendar-popover').boundingBox()
    expect(panelBox!.y + panelBox!.height).toBeLessThanOrEqual(640 + 1)
    // The converter (the reported failure) must be visible on open.
    await expectInViewport(page, 'calendar-convert', 'converter button')
    await expectInViewport(page, 'calendar-converter-year', 'converter year input')
    // Scroll the panel to the bottom: internal scrolling must still work
    // for taller content (occasions / converter results).
    await page.evaluate(() => {
      const p = document.querySelector('[data-testid="calendar-popover"]') as HTMLElement
      p.scrollTop = p.scrollHeight
    })
    await expectInViewport(page, 'calendar-convert', 'converter button after scrolling')
    // Run a conversion: Gregorian 2026-11-30 -> Jalali 1405-09-09.
    await page.getByTestId('calendar-converter-source-gregorian').click()
    await page.getByTestId('calendar-converter-year').fill('2026')
    await page.getByTestId('calendar-converter-month').fill('11')
    await page.getByTestId('calendar-converter-day').fill('30')
    await page.getByTestId('calendar-convert').click()
    await expect(page.getByTestId('calendar-converter-result-jalali')).toContainText('۹ آذر ۱۴۰۵')
    // The grid must have jumped to the converted date.
    await expect(page.locator('.cal-day.selected')).toHaveAttribute(
      'data-testid',
      'calendar-day-1405-09-09',
    )
    // Back-to-today: move away first, then return to the day captured
    // at open (the conversion above moved the grid to 1405-09-09, which
    // is not today — so "today" is the captured value, not the
    // converted one).
    await page.getByTestId('calendar-prev').click()
    await page.getByTestId('calendar-prev').click()
    await page.getByTestId('calendar-today').click()
    await expect(page.getByTestId('calendar-title')).toHaveText(todayTitle!)
    await expect(page.locator('.cal-day.selected')).toHaveAttribute(
      'data-testid',
      todaySelected!,
    )
  })

  test('360px wide, 640px tall: converter reachable, conversion works, back-to-today works', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 360, height: 640 })
    await openPopover(page)
    const todayTitle = await page.getByTestId('calendar-title').textContent()
    const todaySelected = await page.locator('.cal-day.selected').getAttribute('data-testid')
    const panelBox = await page.getByTestId('calendar-popover').boundingBox()
    expect(panelBox!.y + panelBox!.height).toBeLessThanOrEqual(640 + 1)
    await expectInViewport(page, 'calendar-convert', 'converter button')
    await expectInViewport(page, 'calendar-converter-year', 'converter year input')
    await page.evaluate(() => {
      const p = document.querySelector('[data-testid="calendar-popover"]') as HTMLElement
      p.scrollTop = p.scrollHeight
    })
    await expectInViewport(page, 'calendar-convert', 'converter button after scrolling')
    await page.getByTestId('calendar-converter-source-gregorian').click()
    await page.getByTestId('calendar-converter-year').fill('2026')
    await page.getByTestId('calendar-converter-month').fill('11')
    await page.getByTestId('calendar-converter-day').fill('30')
    await page.getByTestId('calendar-convert').click()
    await expect(page.getByTestId('calendar-converter-result-jalali')).toContainText('۹ آذر ۱۴۰۵')
    await expect(page.locator('.cal-day.selected')).toHaveAttribute(
      'data-testid',
      'calendar-day-1405-09-09',
    )
    await page.getByTestId('calendar-prev').click()
    await page.getByTestId('calendar-prev').click()
    await page.getByTestId('calendar-today').click()
    await expect(page.getByTestId('calendar-title')).toHaveText(todayTitle!)
    await expect(page.locator('.cal-day.selected')).toHaveAttribute(
      'data-testid',
      todaySelected!,
    )
  })

  test('412px wide, 915px tall: converter visible on open', async ({ page }) => {
    await page.setViewportSize({ width: 412, height: 915 })
    await openPopover(page)
    await expectInViewport(page, 'calendar-convert', 'converter button')
  })
})
