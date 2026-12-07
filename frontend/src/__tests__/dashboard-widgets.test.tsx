import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import App from '../App'
import { normalizeDashboardLayout } from '../dashboardLayout'
import { cannedGet, resetCannedRound, resetCannedWidgetsRound } from '../cannedData'

// Dashboard widget collapse / reorder / resize (round 3 item 6,
// user 2026-12-01): pointer-based drag + resize, persisted per admin
// through the demo mock (GET/PUT /dashboard/layout) and localStorage,
// surviving a remount. The API is NOT mocked here — persist() must
// really write through cannedGet, or the round-trip proves nothing.
// Same live stub as the other suites: mock data served synchronously.
vi.mock('../live/useLiveData', () => import('./live-stub'))

beforeEach(() => {
  resetCannedRound()
  resetCannedWidgetsRound()
  window.localStorage.clear()
  window.localStorage.setItem('autods.token', 'test-token')
  window.localStorage.setItem('autods.user', JSON.stringify({ username: 'demo', email: 'canned@autods.local', role: 'super_admin' }))
})

function renderAuthed(route: string) {
  window.location.hash = '#/' + route
  return render(<App />)
}

function widgetOrder(): string[] {
  const shells = screen.getByTestId('dashboard-widgets').querySelectorAll('.widget-shell')
  return Array.from(shells).map((el) => el.getAttribute('data-testid') || '')
}

async function renderDashboard() {
  const result = renderAuthed('dashboard')
  await waitFor(() => expect(screen.getByTestId('dashboard-widgets')).toBeInTheDocument())
  return result
}

/** Pointer-drag the grip onto a target shell (elementFromPoint is
 * stubbed: jsdom has no layout, so it cannot resolve the point). */
function pointerDrag(sourceTestId: string, targetTestId: string) {
  const target = screen.getByTestId(targetTestId)
  // jsdom has no elementFromPoint at all — assign it directly.
  const doc = document as unknown as Record<string, unknown>
  const prev = doc.elementFromPoint
  doc.elementFromPoint = () => target
  try {
    act(() => {
      pointerDown(screen.getByTestId(sourceTestId), 10, 10)
      window.dispatchEvent(new MouseEvent('pointermove', { clientX: 10, clientY: 200 }))
      window.dispatchEvent(new MouseEvent('pointerup', { clientX: 10, clientY: 200 }))
    })
  } finally {
    if (prev === undefined) delete doc.elementFromPoint
    else doc.elementFromPoint = prev
  }
}

/** Dispatch a pointerdown React can hear in jsdom (no PointerEvent). */
function pointerDown(el: HTMLElement, x: number, y: number) {
  fireEvent(el, new MouseEvent('pointerdown', { bubbles: true, cancelable: true, clientX: x, clientY: y }))
}

function pointerResize(dx: number, dy: number) {
  pointerDown(screen.getByTestId('widget-resize-service-status'), 0, 0)
  window.dispatchEvent(new MouseEvent('pointermove', { clientX: dx, clientY: dy }))
  window.dispatchEvent(new MouseEvent('pointerup', { clientX: dx, clientY: dy }))
}

describe('dashboard widgets: collapse / reorder / resize (round 3 item 6)', () => {
  it('collapse toggles the body; service-status heals to expanded on remount, other widgets persist', async () => {
    const { unmount: unmount1 } = await renderDashboard()
    expect(screen.getByTestId('service-status-group-active')).toBeInTheDocument()
    // In-session collapse works for service-status.
    fireEvent.click(screen.getByTestId('widget-collapse-service-status'))
    expect(screen.queryByTestId('service-status-group-active')).not.toBeInTheDocument()
    expect(screen.getByTestId('widget-collapse-service-status')).toHaveAttribute('aria-expanded', 'false')
    // But service-status collapse does NOT persist: the normalizer
    // drops it, so a stale collapsed state self-heals to expanded on
    // the next load (live defect 2026-12-02: the widget showed an
    // empty card reading «باز کردن ویجت» on fresh loads).
    expect(cannedGet('/dashboard/layout')).toMatchObject({ collapsed: {} })
    expect(JSON.parse(window.localStorage.getItem('autods.dashboard.layout') ?? '{}').collapsed)
      .toEqual({})
    unmount1()
    const { unmount: unmount2 } = await renderDashboard()
    // Healed: service-status is expanded again on remount.
    expect(screen.getByTestId('service-status-group-active')).toBeInTheDocument()
    expect(screen.getByTestId('widget-collapse-service-status')).toHaveAttribute('aria-expanded', 'true')
    // Collapse persistence still works for other widgets.
    fireEvent.click(screen.getByTestId('widget-collapse-recent-customers'))
    expect(screen.getByTestId('widget-collapse-recent-customers')).toHaveAttribute('aria-expanded', 'false')
    expect(cannedGet('/dashboard/layout')).toMatchObject({ collapsed: { 'recent-customers': true } })
    unmount2()
    await renderDashboard()
    expect(screen.getByTestId('widget-collapse-recent-customers')).toHaveAttribute('aria-expanded', 'false')
  })

  it('pointer drag reorders and the order persists across remount', async () => {
    const { unmount } = await renderDashboard()
    pointerDrag('widget-drag-service-status', 'widget-last-packages')
    expect(widgetOrder()).toEqual([
      'widget-recent-customers', 'widget-high-usage', 'widget-active-devices',
      'widget-service-status', 'widget-last-packages', 'widget-hourly-traffic',
    ])
    expect(cannedGet('/dashboard/layout')).toMatchObject({
      order: ['recent-customers', 'high-usage', 'active-devices', 'service-status', 'last-packages', 'hourly-traffic'],
    })
    unmount()
    await renderDashboard()
    expect(widgetOrder()).toEqual([
      'widget-recent-customers', 'widget-high-usage', 'widget-active-devices',
      'widget-service-status', 'widget-last-packages', 'widget-hourly-traffic',
    ])
  })

  it('pointer drag onto the dragged widget itself is a no-op', async () => {
    await renderDashboard()
    pointerDrag('widget-drag-service-status', 'widget-service-status')
    expect(widgetOrder()[0]).toBe('widget-service-status')
  })

  it('resize commits a span + pixel height and persists across remount (round 17: pixel width stored, not rendered)', async () => {
    const { unmount } = await renderDashboard()
    pointerResize(100, 50)
    await waitFor(() => expect(screen.getByTestId('widget-service-status').style.height).toBe('350px'))
    expect(screen.getByTestId('widget-service-status').style.gridColumn).toBe('span 2')
    // ROUND 17 A: the dragged pixel width still persists (pw: 500 =
    // the 400px jsdom start width + the 100px drag) — the backend
    // accepts pw (validated + clamped there, never a 400 for it) —
    // but it is NOT rendered any more: a rendered 500px width inside
    // a wider span track left a ~430px dead band no widget could
    // fill, so the span + grid now decide the rendered width and the
    // grid always reflows gaplessly.
    expect(screen.getByTestId('widget-service-status').style.width).toBe('')
    expect(cannedGet('/dashboard/layout')).toMatchObject({
      sizes: { 'service-status': { w: 2, h: 350, pw: 500 } },
    })
    unmount()
    await renderDashboard()
    expect(screen.getByTestId('widget-service-status').style.height).toBe('350px')
    expect(screen.getByTestId('widget-service-status').style.gridColumn).toBe('span 2')
    expect(screen.getByTestId('widget-service-status').style.width).toBe('')
  })

  it('a narrow drag clamps the persisted pixel width at the 280px minimum (round 17: rendered width follows the span)', async () => {
    await renderDashboard()
    // -200px wide clamps the live width at 280 (400 - 200 = 200 < 280);
    // +40px tall commits. In jsdom the grid is 0 wide so the span
    // threshold is 0 and any drag spans 2 — span 1 is covered by the
    // 412px Playwright probe instead. The clamped 280px width still
    // persists as pw (live defect 2026-12-02), but round 17 no longer
    // renders it: the widget fills its span track instead, so no dead
    // band is left in the grid.
    pointerResize(-200, 40)
    await waitFor(() => expect(screen.getByTestId('widget-service-status').style.height).toBe('340px'))
    expect(screen.getByTestId('widget-service-status').style.gridColumn).toBe('span 2')
    expect(screen.getByTestId('widget-service-status').style.width).toBe('')
    expect(cannedGet('/dashboard/layout')).toMatchObject({
      sizes: { 'service-status': { w: 2, h: 340, pw: 280 } },
    })
  })

  it('mock PUT normalizes a legacy pixel width to span 1', () => {
    expect(cannedGet('/dashboard/layout', {
      order: ['service-status'],
      sizes: { 'service-status': { w: 472, h: 456 } },
      collapsed: {},
    })).toMatchObject({ sizes: { 'service-status': { w: 1, h: 456 } } })
    expect(cannedGet('/dashboard/layout')).toMatchObject({
      sizes: { 'service-status': { w: 1, h: 456 } },
    })
  })

  it('read path normalizes a legacy pixel-width layout (user report 2026-12-02)', async () => {
    // Direct: the shared normalizer turns pixel widths into span 1,
    // clamps heights, filters unknown ids and fills order gaps; the
    // persisted pixel width pw clamps to 280..900 and a non-number pw
    // is dropped (live defect 2026-12-02: pw is what makes a narrower
    // drag stick instead of snapping back to the column width).
    // service-status is dropped from collapsed: the primary widget
    // always loads expanded (live defect 2026-12-02: a stale
    // collapsed=true left it an empty card on fresh loads).
    expect(normalizeDashboardLayout({
      order: ['service-status'],
      sizes: { 'service-status': { w: 472, h: 456, pw: 1200 }, 'hourly-traffic': { w: 520, h: 900, pw: 'wide' as unknown as number } },
      collapsed: { 'service-status': true },
    })).toEqual({
      order: ['service-status', 'recent-customers', 'high-usage', 'active-devices', 'last-packages', 'hourly-traffic'],
      sizes: { 'service-status': { w: 1, h: 456, pw: 900 }, 'hourly-traffic': { w: 1, h: 800 } },
      collapsed: {},
    })
    // End-to-end through module init: a stale stored layout self-heals
    // on load — the stored value itself is rewritten normalized.
    window.localStorage.setItem('autods.dashboard.layout', JSON.stringify({
      order: ['service-status', 'recent-customers', 'high-usage', 'active-devices', 'last-packages', 'hourly-traffic'],
      sizes: { 'service-status': { w: 472, h: 300 } },
      collapsed: {},
    }))
    vi.resetModules()
    const fresh = await import('../cannedData')
    expect(fresh.cannedGet('/dashboard/layout')).toMatchObject({
      sizes: { 'service-status': { w: 1, h: 300 } },
    })
    expect(JSON.parse(window.localStorage.getItem('autods.dashboard.layout') ?? '{}').sizes['service-status'].w).toBe(1)
  })

  it('collapse + reorder + resize combine in one persisted layout', async () => {
    const { unmount } = await renderDashboard()
    fireEvent.click(screen.getByTestId('widget-collapse-high-usage'))
    pointerDrag('widget-drag-hourly-traffic', 'widget-service-status')
    pointerResize(100, 50)
    await waitFor(() => expect(screen.getByTestId('widget-service-status').style.height).toBe('350px'))
    expect(cannedGet('/dashboard/layout')).toMatchObject({
      order: ['hourly-traffic', 'service-status', 'recent-customers', 'high-usage', 'active-devices', 'last-packages'],
      sizes: { 'service-status': { w: 2, h: 350, pw: 500 } },
      collapsed: { 'high-usage': true },
    })
    unmount()
    await renderDashboard()
    expect(widgetOrder()[0]).toBe('widget-hourly-traffic')
    expect(screen.getByTestId('widget-high-usage').querySelector('.widget-shell-body')).toBeNull()
    expect(screen.getByTestId('widget-service-status').style.gridColumn).toBe('span 2')
  })
})
