// Header calendar popover (user, 2026-11-30): UI flows — open, switch
// systems, converter jump, invalid input, back-to-today, persistence.
// The date math itself is verified against Intl in calendar.test.ts;
// here the converter uses fixed dates (2026-11-30 -> 1405-09-09).
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import App from '../App'
import { resetMockRound } from '../mockData'
import { formatCalDate, todayIn, type CalendarSystem } from '../calendar'

vi.mock('../live/useLiveData', () => import('./live-stub'))

vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api')>()
  return {
    ...actual,
    apiPost: vi.fn(async () => ({ data: { status: 'ok' }, source: 'mock' as const })),
    apiPut: vi.fn(async () => ({ data: { status: 'ok' }, source: 'mock' as const })),
    apiDelete: vi.fn(async () => ({ data: { status: 'ok' }, source: 'mock' as const })),
  }
})

beforeEach(() => {
  resetMockRound()
  vi.clearAllMocks()
  window.localStorage.clear()
  window.localStorage.setItem('autods.token', 'test-token')
  window.localStorage.setItem('autods.user', JSON.stringify({ username: 'demo', role: 'super_admin', email: 'demo@autods.local' }))
})

function renderAuthed(route: string) {
  window.location.hash = '#/' + route
  return render(<App />)
}

async function openPopover() {
  renderAuthed('dashboard')
  const button = await screen.findByTestId('calendar-button')
  fireEvent.click(button)
  await waitFor(() => expect(screen.getByTestId('calendar-popover')).toBeInTheDocument())
}

describe('header calendar popover', () => {
  it('button sits in the header, immediately before the bell (DOM order inside the dir=ltr group)', async () => {
    renderAuthed('dashboard')
    const button = await screen.findByTestId('calendar-button')
    const bell = await screen.findByTestId('notifications-bell')
    expect(button.closest('.header-cal-bell-group')).not.toBeNull()
    expect(button.compareDocumentPosition(bell) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('opens on the current month (default Jalali) with today selected', async () => {
    await openPopover()
    const today = todayIn('jalali')
    expect(screen.getByTestId('calendar-title').textContent).toContain(
      formatCalDate('jalali', { y: today.y, m: today.m, d: 1 }, 'fa').split(' ').slice(1).join(' '),
    )
    const selected = document.querySelector('.cal-day.selected')
    expect(selected).not.toBeNull()
    expect(selected?.getAttribute('data-testid')).toBe(
      `calendar-day-${today.y}-${String(today.m).padStart(2, '0')}-${String(today.d).padStart(2, '0')}`,
    )
  })

  it('switches systems and keeps the same day selected', async () => {
    await openPopover()
    fireEvent.click(screen.getByTestId('calendar-system-gregorian'))
    const gToday = todayIn('gregorian')
    // The month name follows the APP language (fa here), derived from
    // TODAY's date — never hardcoded (it rolled from November to
    // December on 2026-12-01 and the old literal broke).
    expect(screen.getByTestId('calendar-title').textContent).toContain(
      formatCalDate('gregorian', { y: gToday.y, m: gToday.m, d: 1 }, 'fa').split(' ').slice(1).join(' '),
    )
    expect(document.querySelector('.cal-day.selected')?.getAttribute('data-testid')).toBe(
      `calendar-day-${gToday.y}-${String(gToday.m).padStart(2, '0')}-${String(gToday.d).padStart(2, '0')}`,
    )
    fireEvent.click(screen.getByTestId('calendar-system-hijri'))
    const hToday = todayIn('hijri')
    expect(document.querySelector('.cal-day.selected')?.getAttribute('data-testid')).toBe(
      `calendar-day-${hToday.y}-${String(hToday.m).padStart(2, '0')}-${String(hToday.d).padStart(2, '0')}`,
    )
    // Persistence: the choice is stored for the next load.
    expect(window.localStorage.getItem('autods.calendar.system')).toBe('hijri')
  })

  it('converter: Gregorian 2026-11-30 shows 1405-09-09 + Hijri, and Convert jumps the grid', async () => {
    await openPopover()
    fireEvent.click(screen.getByTestId('calendar-converter-source-gregorian'))
    fireEvent.change(screen.getByTestId('calendar-converter-year'), { target: { value: '2026' } })
    fireEvent.change(screen.getByTestId('calendar-converter-month'), { target: { value: '11' } })
    fireEvent.change(screen.getByTestId('calendar-converter-day'), { target: { value: '30' } })
    await waitFor(() => expect(screen.getByTestId('calendar-converter-result-jalali')).toBeInTheDocument())
    expect(screen.getByTestId('calendar-converter-result-jalali').textContent).toContain('۹ آذر ۱۴۰۵')
    expect(screen.getByTestId('calendar-converter-result-hijri').textContent).toContain('۲۰')
    fireEvent.click(screen.getByTestId('calendar-convert'))
    expect(screen.getByTestId('calendar-title').textContent).toContain('آذر')
    expect(document.querySelector('.cal-day.selected')?.getAttribute('data-testid')).toBe('calendar-day-1405-09-09')
    // Jumping to 1 Farvardin 1405 shows the Nowruz occasion
    // (Nowruz 1405 is 2026-03-21, not 03-20 — that is Esfand 29, Oil Day).
    fireEvent.change(screen.getByTestId('calendar-converter-year'), { target: { value: '2026' } })
    fireEvent.change(screen.getByTestId('calendar-converter-month'), { target: { value: '3' } })
    fireEvent.change(screen.getByTestId('calendar-converter-day'), { target: { value: '21' } })
    fireEvent.click(screen.getByTestId('calendar-convert'))
    await waitFor(() => expect(screen.getByTestId('calendar-occasions').textContent).toContain('نوروز'))
  })

  it('converter: Shamsi 1405/9/9 typed in Persian digits converts (live-check defect, 2026-12-01)', async () => {
    await openPopover()
    fireEvent.click(screen.getByTestId('calendar-converter-source-jalali'))
    fireEvent.change(screen.getByTestId('calendar-converter-year'), { target: { value: '۱۴۰۵' } })
    fireEvent.change(screen.getByTestId('calendar-converter-month'), { target: { value: '۹' } })
    fireEvent.change(screen.getByTestId('calendar-converter-day'), { target: { value: '۹' } })
    await waitFor(() => expect(screen.getByTestId('calendar-converter-result-gregorian')).toBeInTheDocument())
    expect(screen.getByTestId('calendar-converter-result-gregorian').textContent).toContain('۲۰۲۶')
    expect(screen.queryByTestId('calendar-converter-error')).not.toBeInTheDocument()
    fireEvent.click(screen.getByTestId('calendar-convert'))
    expect(document.querySelector('.cal-day.selected')?.getAttribute('data-testid')).toBe('calendar-day-1405-09-09')
  })

  it('converter: Hijri 1448/6/21 converts from Hijri source (live-check defect, 2026-12-01)', async () => {
    await openPopover()
    fireEvent.click(screen.getByTestId('calendar-converter-source-hijri'))
    fireEvent.change(screen.getByTestId('calendar-converter-year'), { target: { value: '1448' } })
    fireEvent.change(screen.getByTestId('calendar-converter-month'), { target: { value: '6' } })
    fireEvent.change(screen.getByTestId('calendar-converter-day'), { target: { value: '21' } })
    await waitFor(() => expect(screen.getByTestId('calendar-converter-result-gregorian')).toBeInTheDocument())
    expect(screen.getByTestId('calendar-converter-result-jalali').textContent).toContain('آذر')
    expect(screen.queryByTestId('calendar-converter-error')).not.toBeInTheDocument()
  })

  it('converter: invalid input shows an inline error and does not jump', async () => {
    await openPopover()
    const titleBefore = screen.getByTestId('calendar-title').textContent
    fireEvent.click(screen.getByTestId('calendar-converter-source-jalali'))
    fireEvent.change(screen.getByTestId('calendar-converter-year'), { target: { value: '1405' } })
    fireEvent.change(screen.getByTestId('calendar-converter-month'), { target: { value: '13' } })
    fireEvent.change(screen.getByTestId('calendar-converter-day'), { target: { value: '1' } })
    fireEvent.click(screen.getByTestId('calendar-convert'))
    expect(screen.getByTestId('calendar-converter-error')).toBeInTheDocument()
    expect(screen.getByTestId('calendar-title').textContent).toBe(titleBefore)
  })

  it('back-to-today returns to the current month with today selected', async () => {
    await openPopover()
    fireEvent.click(screen.getByTestId('calendar-prev'))
    fireEvent.click(screen.getByTestId('calendar-prev'))
    const today = todayIn('jalali' as CalendarSystem)
    fireEvent.click(screen.getByTestId('calendar-today'))
    expect(document.querySelector('.cal-day.selected')?.getAttribute('data-testid')).toBe(
      `calendar-day-${today.y}-${String(today.m).padStart(2, '0')}-${String(today.d).padStart(2, '0')}`,
    )
  })

  it('closes on Escape', async () => {
    await openPopover()
    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByTestId('calendar-popover')).not.toBeInTheDocument())
  })

  it('regression (round 3, item 15): the popover max-height is clamped to the visible viewport', async () => {
    // Root cause: the panel's cap was a fixed `max-height: 80vh` that
    // ignored the panel's top offset and the mobile browser chrome, so
    // on short phones the date converter extended past the visible
    // viewport (converter button bottom 663px in a 640px viewport).
    // The component now clamps maxHeight to innerHeight - top - 8.
    // jsdom lays out nothing (button rect is 0), so this guards the
    // clamp itself; the Playwright probe
    // (e2e/calendar-popover-phone.probe.spec.ts) asserts the real
    // converter position at 412x640 and 360x640.
    await openPopover()
    const panel = screen.getByTestId('calendar-popover')
    expect(panel.style.maxHeight).not.toBe('')
    expect(Number.parseInt(panel.style.maxHeight, 10)).toBeLessThanOrEqual(window.innerHeight)
    expect(Number.parseInt(panel.style.maxHeight, 10)).toBeGreaterThan(0)
    // The converter must be part of the rendered panel.
    expect(screen.getByTestId('calendar-convert')).toBeInTheDocument()
    expect(screen.getByTestId('calendar-converter-year')).toBeInTheDocument()
  })
})
