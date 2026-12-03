// Shared date picker (user, 2026-12-02): grid correctness in all 3
// systems, conversion round-trips, Persian-digit typing, system switch,
// Gregorian-ISO emission, invalid-date rejection, min/max, today,
// open/close behaviour. The conversion engine itself is verified
// against Intl in calendar.test.ts; here the picker is checked end to
// end against the known anchor 1405-09-12 Jalali = 2026-12-03
// Gregorian = 1448-06-23 Hijri (tabular; cf. calendar.test.ts: the
// 2026-11-30 anchor is 20 Jumada II 1448).
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { DatePicker, parseTypedDate, toGregorianIso } from '../components/DatePicker'
import {
  convertDate,
  formatCalDateIso,
  gregorianToJdn,
  jdnToGregorian,
  monthName,
  todayIn,
  type CalendarSystem,
} from '../calendar'

const ANCHOR_GREG = '2026-12-03'
const ANCHOR_JALALI = { y: 1405, m: 9, d: 12 }
const ANCHOR_HIJRI = { y: 1448, m: 6, d: 23 }

beforeEach(() => {
  window.localStorage.clear()
  vi.clearAllMocks()
})

function renderPicker(props: Partial<Parameters<typeof DatePicker>[0]> = {}) {
  const onChange = vi.fn()
  const utils = render(
    <DatePicker value="" onChange={onChange} lang="fa" testId="dp" {...props} />,
  )
  return { ...utils, onChange }
}

function openPopup() {
  fireEvent.focus(screen.getByTestId('dp'))
  expect(screen.getByTestId('dp-popup')).toBeInTheDocument()
}

describe('parseTypedDate / toGregorianIso helpers', () => {
  it('round-trips the anchor in all 3 systems', () => {
    expect(convertDate(ANCHOR_JALALI, 'jalali', 'gregorian')).toEqual({ y: 2026, m: 12, d: 3 })
    expect(convertDate({ y: 2026, m: 12, d: 3 }, 'gregorian', 'jalali')).toEqual(ANCHOR_JALALI)
    expect(convertDate(ANCHOR_HIJRI, 'hijri', 'gregorian')).toEqual({ y: 2026, m: 12, d: 3 })
    expect(convertDate({ y: 2026, m: 12, d: 3 }, 'gregorian', 'hijri')).toEqual(ANCHOR_HIJRI)
    expect(toGregorianIso(ANCHOR_JALALI, 'jalali')).toBe(ANCHOR_GREG)
    expect(toGregorianIso(ANCHOR_HIJRI, 'hijri')).toBe(ANCHOR_GREG)
  })

  it('round-trips every day of 2026 across all systems', () => {
    const start = gregorianToJdn(2026, 1, 1)
    const end = gregorianToJdn(2026, 12, 31)
    for (let jdn = start; jdn <= end; jdn++) {
      const g = jdnToGregorian(jdn)
      for (const system of ['jalali', 'hijri'] as const) {
        const converted = convertDate(g, 'gregorian', system)
        expect(convertDate(converted, system, 'gregorian')).toEqual(g)
      }
    }
  })

  it('accepts Persian and Arabic digits, rejects impossible dates', () => {
    expect(parseTypedDate('۱۴۰۵-۰۹-۱۲', 'jalali')).toEqual(ANCHOR_JALALI)
    expect(parseTypedDate('١٤٠٥-٠٩-١٢', 'jalali')).toEqual(ANCHOR_JALALI)
    expect(parseTypedDate('1405-9-12', 'jalali')).toEqual(ANCHOR_JALALI)
    expect(parseTypedDate('1405-13-01', 'jalali')).toBeNull() // no month 13
    expect(parseTypedDate('1405-07-31', 'jalali')).toBeNull() // Mehr has 30 days
    expect(parseTypedDate('2026-02-30', 'gregorian')).toBeNull()
    expect(parseTypedDate('2026-12-3', 'gregorian')).toEqual({ y: 2026, m: 12, d: 3 })
    expect(parseTypedDate('12-03', 'gregorian')).toBeNull()
    expect(parseTypedDate('', 'jalali')).toBeNull()
  })
})

describe('DatePicker component', () => {
  it('shows the stored Gregorian value as a Jalali date (fa, default system)', () => {
    renderPicker({ value: ANCHOR_GREG })
    // 1405-09-12 in Persian digits.
    expect(screen.getByTestId('dp')).toHaveValue('۱۴۰۵-۰۹-۱۲')
  })

  it('shows the stored value in Gregorian when the admin setting is Gregorian', () => {
    window.localStorage.setItem('autods.calendar.system', 'gregorian')
    renderPicker({ value: ANCHOR_GREG })
    // Gregorian system, but fa still localizes the digits.
    expect(screen.getByTestId('dp')).toHaveValue('۲۰۲۶-۱۲-۰۳')
  })

  it('opens on the stored month (Jalali) with the stored day selected', () => {
    renderPicker({ value: ANCHOR_GREG })
    openPopup()
    expect(screen.getByTestId('dp-title').textContent).toContain('آذر')
    expect(screen.getByTestId('dp-title').textContent).toContain('۱۴۰۵')
    const selected = document.querySelector('.dp-panel .cal-day.selected')
    expect(selected?.getAttribute('data-testid')).toBe(`dp-day-${ANCHOR_GREG}`)
  })

  it('grid shows the anchor month in all 3 systems', () => {
    renderPicker({ value: ANCHOR_GREG })
    openPopup()
    // Jalali (default): Azar 1405.
    expect(screen.getByTestId('dp-title').textContent).toContain(monthName('jalali', 9, 'fa'))
    // Gregorian: December 2026.
    fireEvent.click(screen.getByTestId('dp-system-gregorian'))
    expect(screen.getByTestId('dp-title').textContent).toContain(monthName('gregorian', 12, 'fa'))
    expect(screen.getByTestId('dp-title').textContent).toContain('۲۰۲۶')
    // Hijri: Jumada II 1448.
    fireEvent.click(screen.getByTestId('dp-system-hijri'))
    expect(screen.getByTestId('dp-title').textContent).toContain(monthName('hijri', 6, 'fa'))
    expect(screen.getByTestId('dp-title').textContent).toContain('۱۴۴۸')
    // The same physical day stays selected through every switch.
    expect(document.querySelector('.dp-panel .cal-day.selected')?.getAttribute('data-testid'))
      .toBe(`dp-day-${ANCHOR_GREG}`)
  })

  it('system switch changes the displayed (typed) value, not the stored one', () => {
    const { onChange } = renderPicker({ value: ANCHOR_GREG })
    openPopup()
    fireEvent.click(screen.getByTestId('dp-system-gregorian'))
    // Input now shows the Gregorian form (fa digits); nothing was emitted.
    expect(screen.getByTestId('dp')).toHaveValue('۲۰۲۶-۱۲-۰۳')
    expect(onChange).not.toHaveBeenCalled()
    fireEvent.click(screen.getByTestId('dp-system-hijri'))
    expect(screen.getByTestId('dp')).toHaveValue('۱۴۴۸-۰۶-۲۳')
    expect(onChange).not.toHaveBeenCalled()
  })

  it('day click emits the Gregorian ISO and closes the popup', () => {
    const { onChange } = renderPicker({ value: '' })
    openPopup()
    fireEvent.click(screen.getByTestId(`dp-day-${ANCHOR_GREG}`))
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenCalledWith(ANCHOR_GREG)
    expect(screen.queryByTestId('dp-popup')).not.toBeInTheDocument()
  })

  it('typing Persian digits emits the Gregorian ISO', () => {
    const { onChange } = renderPicker({ value: '' })
    const input = screen.getByTestId('dp')
    fireEvent.change(input, { target: { value: '۱۴۰۵-۰۹-۱۲' } })
    expect(onChange).toHaveBeenCalledWith(ANCHOR_GREG)
    fireEvent.blur(input)
    expect(screen.queryByTestId('dp-error')).not.toBeInTheDocument()
  })

  it('typing in Gregorian after a system switch emits the same Gregorian ISO', () => {
    const { onChange } = renderPicker({ value: '' })
    openPopup()
    fireEvent.click(screen.getByTestId('dp-system-gregorian'))
    fireEvent.click(screen.getByTestId('dp-toggle')) // close via toggle
    const input = screen.getByTestId('dp')
    fireEvent.change(input, { target: { value: '2026-12-03' } })
    expect(onChange).toHaveBeenCalledWith(ANCHOR_GREG)
  })

  it('rejects an invalid typed date: error shown, nothing emitted', () => {
    const { onChange } = renderPicker({ value: '' })
    const input = screen.getByTestId('dp')
    fireEvent.change(input, { target: { value: '۱۴۰۵-۱۳-۰۱' } })
    fireEvent.blur(input)
    expect(screen.getByTestId('dp-error')).toBeInTheDocument()
    expect(onChange).not.toHaveBeenCalled()
    // The invalid text reverts to the stored (empty) value.
    expect(input).toHaveValue('')
  })

  it('rejects an impossible Gregorian date', () => {
    const { onChange } = renderPicker({ value: ANCHOR_GREG })
    openPopup()
    fireEvent.click(screen.getByTestId('dp-system-gregorian'))
    fireEvent.click(screen.getByTestId('dp-toggle'))
    const input = screen.getByTestId('dp')
    fireEvent.change(input, { target: { value: '2026-02-30' } })
    fireEvent.blur(input)
    expect(screen.getByTestId('dp-error')).toBeInTheDocument()
    expect(onChange).not.toHaveBeenCalled()
    expect(input).toHaveValue('۲۰۲۶-۱۲-۰۳')
  })

  it('clearing the input emits an empty string', () => {
    const { onChange } = renderPicker({ value: ANCHOR_GREG })
    const input = screen.getByTestId('dp')
    fireEvent.change(input, { target: { value: '' } })
    expect(onChange).toHaveBeenCalledWith('')
  })

  it('prev/next navigate months and stay in the picker system', () => {
    renderPicker({ value: ANCHOR_GREG })
    openPopup()
    fireEvent.click(screen.getByTestId('dp-next'))
    expect(screen.getByTestId('dp-title').textContent).toContain(monthName('jalali', 10, 'fa'))
    fireEvent.click(screen.getByTestId('dp-prev'))
    fireEvent.click(screen.getByTestId('dp-prev'))
    expect(screen.getByTestId('dp-title').textContent).toContain(monthName('jalali', 8, 'fa'))
  })

  it('back-to-today selects today and closes', () => {
    // Stored value is NOT today, so selecting today must emit.
    const { onChange } = renderPicker({ value: '2026-11-15' })
    openPopup()
    // Move away first so "today" has something to do.
    fireEvent.click(screen.getByTestId('dp-next'))
    fireEvent.click(screen.getByTestId('dp-today'))
    const today = todayIn('gregorian')
    expect(onChange).toHaveBeenCalledWith(formatCalDateIso(today))
    expect(screen.queryByTestId('dp-popup')).not.toBeInTheDocument()
  })

  it('Escape closes the popup without emitting', () => {
    const { onChange } = renderPicker({ value: '' })
    openPopup()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByTestId('dp-popup')).not.toBeInTheDocument()
    expect(onChange).not.toHaveBeenCalled()
  })

  it('outside click closes the popup without emitting', () => {
    const { onChange } = renderPicker({ value: '' })
    openPopup()
    fireEvent.mouseDown(document.body)
    expect(screen.queryByTestId('dp-popup')).not.toBeInTheDocument()
    expect(onChange).not.toHaveBeenCalled()
  })

  it('toggle button opens and closes the popup', () => {
    renderPicker({ value: '' })
    fireEvent.click(screen.getByTestId('dp-toggle'))
    expect(screen.getByTestId('dp-popup')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('dp-toggle'))
    expect(screen.queryByTestId('dp-popup')).not.toBeInTheDocument()
  })

  it('Enter commits a valid typed date and closes the popup', () => {
    const { onChange } = renderPicker({ value: '' })
    const input = screen.getByTestId('dp')
    fireEvent.focus(input)
    fireEvent.change(input, { target: { value: '۱۴۰۵-۰۹-۱۲' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onChange).toHaveBeenCalledWith(ANCHOR_GREG)
    expect(screen.queryByTestId('dp-popup')).not.toBeInTheDocument()
  })

  it('disables days outside min/max', () => {
    renderPicker({ value: ANCHOR_GREG, min: '2026-12-01', max: '2026-12-10' })
    openPopup()
    expect(screen.getByTestId('dp-day-2026-11-30')).toBeDisabled()
    expect(screen.getByTestId('dp-day-2026-12-11')).toBeDisabled()
    expect(screen.getByTestId('dp-day-2026-12-05')).not.toBeDisabled()
  })

  it('renders English UI with no Persian words when lang="en"', () => {
    render(
      <DatePicker value={ANCHOR_GREG} onChange={() => undefined} lang="en" testId="dp-en" />,
    )
    // lang="en" changes language and digits, NOT the calendar system:
    // the default system is still Jalali, shown with Latin digits.
    expect(screen.getByTestId('dp-en')).toHaveValue('1405-09-12')
    fireEvent.focus(screen.getByTestId('dp-en'))
    expect(screen.getByTestId('dp-en-title').textContent).toContain('Azar')
    fireEvent.click(screen.getByTestId('dp-en-system-gregorian'))
    expect(screen.getByTestId('dp-en')).toHaveValue('2026-12-03')
    expect(screen.getByTestId('dp-en-title').textContent).toContain('December')
    expect(screen.getByTestId('dp-en-system-jalali').textContent).toBe('Jalali')
    expect(screen.getByTestId('dp-en-system-gregorian').textContent).toBe('Gregorian')
    expect(screen.getByTestId('dp-en-system-hijri').textContent).toBe('Hijri')
    expect(screen.getByTestId('dp-en-today').textContent).toBe('Back to today')
  })

  it('starts in the initialSystem prop when given', () => {
    renderPicker({ value: ANCHOR_GREG, initialSystem: 'hijri' as CalendarSystem })
    expect(screen.getByTestId('dp')).toHaveValue('۱۴۴۸-۰۶-۲۳')
    openPopup()
    expect(screen.getByTestId('dp-title').textContent).toContain(monthName('hijri', 6, 'fa'))
  })
})
