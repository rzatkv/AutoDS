// Date-picker integration (user, 2026-12-02, Agent 3): the picker
// wired into every date field, the Settings > General display-calendar
// control, and display conversion following the admin's
// calendar_system — in all three systems, fa + en. Anchors (verified
// in calendar.test.ts / date-picker.test.tsx): 2026-12-03 Gregorian =
// 1405-09-12 Jalali = 1448-06-23 Hijri; 2026-11-30 = 1405-09-09 Jalali.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import App from '../App'
import { formatDateInSystem, formatDateTimeInSystem } from '../i18n'
import { convertDate, formatCalDate, fromJdn, toLocaleDigits, todayJdn } from '../calendar'
import { cannedGet, resetCannedRound } from '../cannedData'

vi.mock('../live/useLiveData', () => import('./live-stub'))
vi.mock('qrcode', () => ({ default: { toDataURL: async () => 'data:image/png;base64,FAKEQR' } }))

beforeEach(() => {
  resetCannedRound()
  window.localStorage.clear()
  window.localStorage.setItem('autods.token', 'test-token')
  window.localStorage.setItem('autods.user', JSON.stringify({ username: 'demo', role: 'super_admin', email: 'canned@autods.local' }))
})

function renderLang(lang: 'fa' | 'en', route: string) {
  window.localStorage.setItem('autods.lang', lang)
  window.location.hash = `#/${route}`
  return render(<App />)
}

describe('display conversion: formatDateInSystem', () => {
  it('converts the anchor date in all 3 systems, fa + en', () => {
    // Gregorian
    expect(formatDateInSystem('2026-12-03', 'gregorian', 'en')).toBe('3 December 2026')
    expect(formatDateInSystem('2026-12-03', 'gregorian', 'fa')).toBe('۳ دسامبر ۲۰۲۶')
    // Jalali (2026-12-03 = 1405-09-12)
    expect(formatDateInSystem('2026-12-03', 'jalali', 'en')).toBe('12 Azar 1405')
    expect(formatDateInSystem('2026-12-03', 'jalali', 'fa')).toBe('۱۲ آذر ۱۴۰۵')
    // Hijri (2026-12-03 = 1448-06-23)
    expect(formatDateInSystem('2026-12-03', 'hijri', 'en')).toBe('23 Jumada al-Akhirah 1448')
    expect(formatDateInSystem('2026-12-03', 'hijri', 'fa')).toBe('۲۳ جمادی‌الثانی ۱۴۴۸')
  })

  it('uses the date part of a date-time value and never crashes', () => {
    expect(formatDateInSystem('2026-11-30T10:00:00Z', 'jalali', 'fa')).toBe('۹ آذر ۱۴۰۵')
    expect(formatDateInSystem('', 'jalali', 'fa')).toBe('—')
    expect(formatDateInSystem(null, 'gregorian', 'en')).toBe('—')
    expect(formatDateInSystem(undefined, 'hijri', 'en')).toBe('—')
    // A non-date period label (e.g. a weekly bucket) passes through
    // unchanged, so chart labels never break.
    expect(formatDateInSystem('2026-W44', 'jalali', 'fa')).toBe('2026-W44')
    expect(formatDateInSystem('not-a-date', 'jalali', 'en')).toBe('not-a-date')
  })

  it('round-trips every day of 2026 through all 3 systems', () => {
    for (let m = 1; m <= 12; m++) {
      for (const d of [1, 15, 28]) {
        const iso = `2026-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
        for (const system of ['jalali', 'gregorian', 'hijri'] as const) {
          const [y, mo, da] = iso.split('-').map(Number)
          const converted = convertDate({ y, m: mo, d: da }, 'gregorian', system)
          expect(convertDate(converted, system, 'gregorian')).toEqual({ y, m: mo, d: da })
          expect(formatDateInSystem(iso, system, 'en')).toBe(formatCalDate(system, converted, 'en'))
        }
      }
    }
  })
})

describe('display conversion: formatDateTimeInSystem', () => {
  it('shows the converted date plus the local time, fa + en', () => {
    // Midday UTC keeps the calendar day in every timezone.
    expect(formatDateTimeInSystem('2026-12-03T12:00:00Z', 'gregorian', 'en'))
      .toBe('3 December 2026 12:00:00 PM')
    expect(formatDateTimeInSystem('2026-12-03T12:00:00Z', 'jalali', 'fa'))
      .toBe('۱۲ آذر ۱۴۰۵ ۱۲:۰۰:۰۰')
    expect(formatDateTimeInSystem('2026-12-03T12:00:00Z', 'hijri', 'en'))
      .toContain('23 Jumada al-Akhirah 1448')
  })

  it('a date-only value shows the date alone, with no time', () => {
    expect(formatDateTimeInSystem('2026-12-03', 'jalali', 'fa')).toBe('۱۲ آذر ۱۴۰۵')
    expect(formatDateTimeInSystem('2026-12-03', 'gregorian', 'en')).toBe('3 December 2026')
  })

  it('never renders "Invalid Date"', () => {
    expect(formatDateTimeInSystem('', 'jalali', 'fa')).toBe('—')
    expect(formatDateTimeInSystem(undefined, 'gregorian', 'en')).toBe('—')
    expect(formatDateTimeInSystem('not-a-date', 'hijri', 'en')).toBe('—')
  })
})

describe('Settings > General: display-calendar control', () => {
  it('fa: shows the section with Jalali active by default; switching to Gregorian persists the shared setting', async () => {
    renderLang('fa', 'settings')
    const section = await waitFor(() => screen.getByTestId('display-calendar-section'))
    expect(section).toHaveTextContent('تقویم نمایشی')
    expect(section).toHaveTextContent('تاریخ‌ها در همه‌جای پنل با این تقویم نمایش داده می‌شوند.')
    const jalali = screen.getByTestId('display-calendar-jalali')
    const gregorian = screen.getByTestId('display-calendar-gregorian')
    const hijri = screen.getByTestId('display-calendar-hijri')
    expect(jalali).toHaveTextContent('شمسی')
    expect(gregorian).toHaveTextContent('میلادی')
    expect(hijri).toHaveTextContent('قمری')
    expect(jalali).toHaveAttribute('aria-pressed', 'true')
    expect(gregorian).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(gregorian)
    expect(gregorian).toHaveAttribute('aria-pressed', 'true')
    expect(jalali).toHaveAttribute('aria-pressed', 'false')
    // The SAME stored value the header popover switches — no new key.
    expect(window.localStorage.getItem('autods.calendar.system')).toBe('gregorian')
  })

  it('en: option labels are Jalali / Gregorian / Hijri; a stored Hijri setting is picked up', async () => {
    window.localStorage.setItem('autods.calendar.system', 'hijri')
    renderLang('en', 'settings')
    await waitFor(() => expect(screen.getByTestId('display-calendar-section')).toBeInTheDocument())
    expect(screen.getByTestId('display-calendar-section')).toHaveTextContent('Display calendar')
    expect(screen.getByTestId('display-calendar-jalali')).toHaveTextContent('Jalali')
    expect(screen.getByTestId('display-calendar-gregorian')).toHaveTextContent('Gregorian')
    expect(screen.getByTestId('display-calendar-hijri')).toHaveTextContent('Hijri')
    expect(screen.getByTestId('display-calendar-hijri')).toHaveAttribute('aria-pressed', 'true')
  })

  it('switching the control re-renders displayed dates in the new system', async () => {
    renderLang('fa', 'settings')
    await waitFor(() => expect(screen.getByTestId('display-calendar-section')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('display-calendar-gregorian'))
    // Same App session, another route: the purchased-traffic date
    // (2026-11-20) now shows Gregorian instead of Jalali.
    window.location.hash = '#/purchased-traffic'
    const table = await waitFor(() => screen.getByTestId('purchased-traffic-table'))
    expect(table).toHaveTextContent('۲۰ نوامبر ۲۰۲۶')
    expect(table.textContent).not.toContain('آبان')
  })
})

describe('display follows the stored calendar system on list pages', () => {
  it('fa: purchased traffic shows Jalali by default, Gregorian when stored', async () => {
    renderLang('fa', 'purchased-traffic')
    const table = await waitFor(() => screen.getByTestId('purchased-traffic-table'))
    expect(table).toHaveTextContent('۲۹ آبان ۱۴۰۵')
    expect(table.textContent).not.toContain('2026-11-20')
  })

  it('en: purchased traffic shows Gregorian when stored', async () => {
    window.localStorage.setItem('autods.calendar.system', 'gregorian')
    renderLang('en', 'purchased-traffic')
    const table = await waitFor(() => screen.getByTestId('purchased-traffic-table'))
    expect(table).toHaveTextContent('20 November 2026')
  })

  it('fa: sent notifications show the sent time in Jalali', async () => {
    renderLang('fa', 'sent-notifications')
    const table = await waitFor(() => screen.getByTestId('sent-notifications-table-email'))
    expect(table).toHaveTextContent('آذر')
    expect(table.textContent).not.toContain('2026-11-2')
  })
})

describe('picker wiring: sent-notifications date filter', () => {
  it('picking a from-day filters the table by the Gregorian day', async () => {
    renderLang('fa', 'sent-notifications')
    await waitFor(() => expect(screen.getByTestId('sent-notifications-table-email')).toBeInTheDocument())
    // Email rows run 2026-11-21 .. 2026-11-25; from 2026-11-24 keeps
    // only the Nov 24/25 rows.
    const from = screen.getByTestId('sent-filter-from')
    fireEvent.focus(from)
    fireEvent.click(screen.getByTestId('sent-filter-from-day-2026-11-24'))
    expect(from).toHaveValue('۱۴۰۵-۰۹-۰۳')
    const table = screen.getByTestId('sent-notifications-table-email')
    expect(table).toHaveTextContent('ADS-SRV-2026-000005')
    expect(table).not.toHaveTextContent('ADS-SRV-2026-000003')
    expect(table).not.toHaveTextContent('ADS-SRV-2026-000004')
    // Clearing the field restores the full list.
    fireEvent.change(from, { target: { value: '' } })
    await waitFor(() => expect(screen.getByTestId('sent-notifications-table-email')).toHaveTextContent('ADS-SRV-2026-000003'))
  })
})

describe('follow-up: empty pickers show today in the display system', () => {
  // The placeholder is the component's own fallback
  // (formatTypedDate(todayIn(system))) once the hardcoded ISO
  // placeholder is gone — today in the picker's current system.
  function todayTyped(system: 'jalali' | 'gregorian' | 'hijri', lang: 'fa' | 'en'): string {
    const d = fromJdn(system, todayJdn())
    const pad = (n: number) => String(n).padStart(2, '0')
    return [toLocaleDigits(d.y, lang), toLocaleDigits(pad(d.m), lang), toLocaleDigits(pad(d.d), lang)].join('-')
  }

  it('fa: reports from/to placeholders are today in Jalali, not a raw ISO date', async () => {
    renderLang('fa', 'reports')
    fireEvent.click(screen.getByTestId('report-export-open'))
    const from = await waitFor(() => screen.getByTestId('report-from'))
    expect(from).toHaveValue('')
    expect(from).toHaveAttribute('placeholder', todayTyped('jalali', 'fa'))
    expect(from.getAttribute('placeholder')).not.toContain('2026-12-02')
    expect(screen.getByTestId('report-to')).toHaveAttribute('placeholder', todayTyped('jalali', 'fa'))
  })

  it('en: with a stored Gregorian setting the placeholder is today in Gregorian', async () => {
    window.localStorage.setItem('autods.calendar.system', 'gregorian')
    renderLang('en', 'reports')
    fireEvent.click(screen.getByTestId('report-export-open'))
    const from = await waitFor(() => screen.getByTestId('report-from'))
    expect(from).toHaveAttribute('placeholder', todayTyped('gregorian', 'en'))
  })
})

describe('follow-up: customers birth_date picker + column', () => {
  it('fa: table shows the birth date in Jalali by default', async () => {
    renderLang('fa', 'customers')
    const table = await waitFor(() => screen.getByTestId('customers-table'))
    expect(table).toHaveTextContent('تاریخ تولد')
    // Demo customer 01: birth_date 1990-05-14 = 24 Ordibehesht 1369.
    expect(table).toHaveTextContent('۲۴ اردیبهشت ۱۳۶۹')
    expect(table.textContent).not.toContain('1990-05-14')
  })

  it('en: table shows the birth date in Gregorian when stored', async () => {
    window.localStorage.setItem('autods.calendar.system', 'gregorian')
    renderLang('en', 'customers')
    const table = await waitFor(() => screen.getByTestId('customers-table'))
    expect(table).toHaveTextContent('14 May 1990')
  })

  it('fa: editing a birth date through the picker saves the Gregorian ISO', async () => {
    renderLang('fa', 'customers')
    await waitFor(() => expect(screen.getByTestId('customers-table')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('customer-edit-1'))
    await waitFor(() => expect(screen.getByTestId('customer-form-modal')).toBeInTheDocument())
    const input = screen.getByTestId('customer-form-birth-date')
    expect(input).toHaveValue('۱۳۶۹-۰۲-۲۴')
    fireEvent.focus(input)
    // The popup opens on the stored value's month (Ordibehesht 1369),
    // so pick a day in that grid: 1990-05-20 = 30 Ordibehesht 1369.
    fireEvent.click(screen.getByTestId('customer-form-birth-date-day-1990-05-20'))
    expect(input).toHaveValue('۱۳۶۹-۰۲-۳۰')
    fireEvent.click(screen.getByTestId('customer-form-submit'))
    await waitFor(() => expect(screen.getByTestId('customers-table')).toHaveTextContent('۳۰ اردیبهشت ۱۳۶۹'))
    const customers = (cannedGet('/customers') as { customers: Array<{ id: number; birth_date?: string | null }> }).customers
    expect(customers.find((c) => c.id === 1)?.birth_date).toBe('1990-05-20')
  })

  it('fa: creating a customer with a birth date stores it', async () => {
    renderLang('fa', 'customers')
    await waitFor(() => expect(screen.getByTestId('customers-table')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('customer-create'))
    await waitFor(() => expect(screen.getByTestId('customer-form-modal')).toBeInTheDocument())
    fireEvent.change(screen.getByTestId('customer-form-name'), { target: { value: 'مشتری تولد' } })
    fireEvent.change(screen.getByTestId('customer-form-email'), { target: { value: 'birth@test.invalid' } })
    const input = screen.getByTestId('customer-form-birth-date')
    fireEvent.focus(input)
    // The popup opens on today's month (Azar 1405), so pick a day in
    // that grid: 2026-12-05 = 14 Azar 1405.
    fireEvent.click(screen.getByTestId('customer-form-birth-date-day-2026-12-05'))
    expect(input).toHaveValue('۱۴۰۵-۰۹-۱۴')
    fireEvent.click(screen.getByTestId('customer-form-submit'))
    await waitFor(() => expect(screen.getByTestId('customer-notice')).toHaveTextContent('مشتری ایجاد شد'))
    const customers = (cannedGet('/customers') as { customers: Array<{ display_name?: string; birth_date?: string | null }> }).customers
    const created = customers.find((c) => c.display_name === 'مشتری تولد')
    expect(created?.birth_date).toBe('2026-12-05')
  })
})
