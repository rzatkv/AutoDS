// Header calendar popover (user, 2026-11-30): the conversion engine is
// verified against Intl.DateTimeFormat as an oracle — Intl is used ONLY
// here in tests (and in the probe), never by the app code itself, which
// stays pure arithmetic and fully offline.
import { describe, expect, it } from 'vitest'
import {
  CALENDAR_SYSTEMS,
  convertDate,
  formatCalDate,
  gregorianToJdn,
  hasOccasion,
  isValidDate,
  jdnToGregorian,
  jdnToHijri,
  jdnToJalali,
  monthGrid,
  monthLength,
  occasionKeysForJdn,
  shiftMonth,
  toJdn,
  toLatinDigits,
  todayIn,
  weekdayOfJdn,
  type CalDate,
} from '../calendar'

function intlParts(calendar: string, y: number, m: number, d: number): CalDate {
  const parts = new Intl.DateTimeFormat(`en-u-ca-${calendar}`, {
    year: 'numeric', month: 'numeric', day: 'numeric', timeZone: 'UTC',
  }).formatToParts(new Date(Date.UTC(y, m - 1, d)))
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value)
  return { y: get('year'), m: get('month'), d: get('day') }
}

describe('calendar conversions', () => {
  it('anchors: 2026-11-30 Gregorian = 1405-09-09 Jalali', () => {
    const jdn = gregorianToJdn(2026, 11, 30)
    expect(jdnToJalali(jdn)).toEqual({ y: 1405, m: 9, d: 9 })
    expect(jdnToGregorian(jdn)).toEqual({ y: 2026, m: 11, d: 30 })
    expect(convertDate({ y: 2026, m: 11, d: 30 }, 'gregorian', 'jalali')).toEqual({ y: 1405, m: 9, d: 9 })
    expect(convertDate({ y: 1405, m: 9, d: 9 }, 'jalali', 'gregorian')).toEqual({ y: 2026, m: 11, d: 30 })
    expect(weekdayOfJdn(jdn)).toBe(new Date(2026, 10, 30).getDay()) // Monday
  })

  it('Jalali matches Intl persian for every day 2016..2036', () => {
    const start = Date.UTC(2016, 0, 1)
    const end = Date.UTC(2036, 11, 31)
    for (let t = start; t <= end; t += 86400000) {
      const g = new Date(t)
      const jdn = gregorianToJdn(g.getUTCFullYear(), g.getUTCMonth() + 1, g.getUTCDate())
      const mine = jdnToJalali(jdn)
      const oracle = intlParts('persian', g.getUTCFullYear(), g.getUTCMonth() + 1, g.getUTCDate())
      expect(mine).toEqual(oracle)
    }
  }, 60000)

  // Oracle note: Intl's plain 'islamic' calendar in this Node/ICU build
  // matches NEITHER the tabular algorithm nor the civil one — it agrees
  // with the tabular calendar in January 2016 but is a day ahead by May
  // 2016 (2016-05-07: islamic 8/1/1437 vs tbla/umalqura 7/30/1437) and
  // at the 2026 anchor (2026-11-30: islamic 6/21/1448 vs tbla/umalqura
  // 6/20/1448). The tabular algorithm below is therefore verified
  // against 'islamic-tbla' (the same standard, catching arithmetic
  // bugs) and spot-checked against 'islamic-umalqura' (the independent,
  // observation-based Saudi calendar — catching systematic epoch
  // errors). A ±1 day vs moon-sighted dates is inherent to any
  // algorithmic Hijri calendar.
  it('Hijri (tabular) matches Intl islamic-tbla for every day 2016..2036', () => {
    const start = Date.UTC(2016, 0, 1)
    const end = Date.UTC(2036, 11, 31)
    for (let t = start; t <= end; t += 86400000) {
      const g = new Date(t)
      const jdn = gregorianToJdn(g.getUTCFullYear(), g.getUTCMonth() + 1, g.getUTCDate())
      const mine = jdnToHijri(jdn)
      const oracle = intlParts('islamic-tbla', g.getUTCFullYear(), g.getUTCMonth() + 1, g.getUTCDate())
      expect(mine, `${g.getUTCFullYear()}-${g.getUTCMonth() + 1}-${g.getUTCDate()}`).toEqual(oracle)
    }
  }, 60000)

  it('Hijri matches Intl islamic-umalqura at the anchor dates (±1 day: the tabular calendar legitimately diverges from the sighted Umm al-Qura calendar by a day on some dates)', () => {
    const samples: Array<[number, number, number]> = [
      [2016, 1, 1], [2016, 5, 7], [2026, 11, 30], [2036, 6, 15], [2016, 6, 15],
    ]
    let exact = 0
    for (const [y, m, d] of samples) {
      const mine = jdnToHijri(gregorianToJdn(y, m, d))
      const oracle = intlParts('islamic-umalqura', y, m, d)
      expect(mine.y).toBe(oracle.y)
      expect(mine.m).toBe(oracle.m)
      const diff = Math.abs(toJdn('hijri', mine) - toJdn('hijri', oracle))
      expect(diff, `${y}-${m}-${d}`).toBeLessThanOrEqual(1)
      if (diff === 0) exact += 1
    }
    expect(exact).toBeGreaterThanOrEqual(4)
    // The user-facing anchor is exact: 2026-11-30 = 20 Jumada II 1448.
    expect(jdnToHijri(gregorianToJdn(2026, 11, 30))).toEqual({ y: 1448, m: 6, d: 20 })
  })

  it('toLatinDigits: Persian + Arabic-Indic digits become Latin (live-check defect, 2026-12-01 — ۱۴۰۵/۹/۹ was rejected as invalid because Number("۱۴۰۵") is NaN)', () => {
    expect(toLatinDigits('۱۴۰۵')).toBe('1405')
    expect(toLatinDigits('۹')).toBe('9')
    expect(toLatinDigits('٢٠٢٦')).toBe('2026')
    expect(toLatinDigits('1405')).toBe('1405')
    expect(toLatinDigits('')).toBe('')
    expect(toLatinDigits('۱۴۰۵-۰۹-۰۹')).toBe('1405-09-09')
  })

  it('round-trips every system through JDN', () => {
    const samples: Array<[typeof CALENDAR_SYSTEMS[number], CalDate]> = [
      ['jalali', { y: 1405, m: 9, d: 9 }],
      ['jalali', { y: 1403, m: 12, d: 30 }], // leap-year Esfand
      ['jalali', { y: 1400, m: 1, d: 1 }],
      ['gregorian', { y: 2024, m: 2, d: 29 }], // leap day
      ['gregorian', { y: 2036, m: 12, d: 31 }],
      ['hijri', { y: 1448, m: 6, d: 10 }],
      ['hijri', { y: 1458, m: 12, d: 30 }], // leap-year Dhu al-Hijja
    ]
    for (const [system, date] of samples) {
      expect(isValidDate(system, date)).toBe(true)
      for (const other of CALENDAR_SYSTEMS) {
        expect(convertDate(convertDate(date, system, other), other, system)).toEqual(date)
      }
    }
  })

  it('validates dates (month/day ranges, leap Esfand)', () => {
    expect(isValidDate('jalali', { y: 1405, m: 9, d: 9 })).toBe(true)
    expect(isValidDate('jalali', { y: 1405, m: 13, d: 1 })).toBe(false)
    expect(isValidDate('jalali', { y: 1405, m: 1, d: 32 })).toBe(false)
    expect(isValidDate('jalali', { y: 1403, m: 12, d: 30 })).toBe(true)
    expect(isValidDate('jalali', { y: 1404, m: 12, d: 30 })).toBe(false)
    expect(isValidDate('gregorian', { y: 2024, m: 2, d: 29 })).toBe(true)
    expect(isValidDate('gregorian', { y: 2025, m: 2, d: 29 })).toBe(false)
    expect(isValidDate('hijri', { y: 1448, m: 12, d: 30 })).toBe(hijriLeapCheck(1448))
    expect(isValidDate('gregorian', { y: 2026, m: 11, d: 0 })).toBe(false)
    expect(isValidDate('gregorian', { y: 0, m: 1, d: 1 })).toBe(false)
  })

  it('month grid: 42 cells, Saturday start, consecutive JDNs', () => {
    const cells = monthGrid('jalali', 1405, 9)
    expect(cells).toHaveLength(42)
    for (let i = 1; i < cells.length; i++) expect(cells[i].jdn).toBe(cells[i - 1].jdn + 1)
    const firstInMonth = cells.findIndex((c) => c.inMonth)
    expect(cells[firstInMonth].date).toEqual({ y: 1405, m: 9, d: 1 })
    // 1405-09-01 is a Sunday; Saturday-start offset is 1.
    expect(firstInMonth).toBe(1)
    expect(cells.filter((c) => c.inMonth)).toHaveLength(monthLength('jalali', 1405, 9))
  })

  it('shiftMonth rolls years over', () => {
    expect(shiftMonth(1405, 12, 1)).toEqual({ y: 1406, m: 1 })
    expect(shiftMonth(1405, 1, -1)).toEqual({ y: 1404, m: 12 })
  })

  it('todayIn returns today in every system', () => {
    const now = new Date()
    expect(todayIn('gregorian')).toEqual({ y: now.getFullYear(), m: now.getMonth() + 1, d: now.getDate() })
    expect(convertDate(todayIn('jalali'), 'jalali', 'gregorian')).toEqual(todayIn('gregorian'))
  })

  it('formats dates with localized digits', () => {
    expect(formatCalDate('jalali', { y: 1405, m: 9, d: 9 }, 'fa')).toBe('۹ آذر ۱۴۰۵')
    expect(formatCalDate('jalali', { y: 1405, m: 9, d: 9 }, 'en')).toBe('9 Azar 1405')
    expect(formatCalDate('gregorian', { y: 2026, m: 11, d: 30 }, 'en')).toBe('30 November 2026')
  })
})

function hijriLeapCheck(y: number): boolean {
  return ((11 * y + 14) % 30) < 11
}

describe('calendar occasions', () => {
  it('Nowruz (Jalali 1/1) resolves every year 2016..2036', () => {
    for (let gy = 2016; gy <= 2036; gy++) {
      const jdn = gregorianToJdn(gy, 3, 20)
      // find the Jalali 1/1 of that Gregorian year by scanning March
      let found = false
      for (let d = 19; d <= 22; d++) {
        const jd = gregorianToJdn(gy, 3, d)
        if (jdnToJalali(jd).m === 1 && jdnToJalali(jd).d === 1) {
          expect(occasionKeysForJdn(jd)).toContain('occasionNowruz')
          found = true
        }
      }
      expect(found).toBe(true)
      void jdn
    }
  })

  it('Ashura (Hijri 1/10) and Eid al-Fitr (Hijri 10/1) resolve every Hijri year in the window', () => {
    for (let hy = 1437; hy <= 1458; hy++) {
      expect(occasionKeysForJdn(toJdn('hijri', { y: hy, m: 1, d: 10 }))).toContain('occasionAshura')
      expect(occasionKeysForJdn(toJdn('hijri', { y: hy, m: 10, d: 1 }))).toContain('occasionEidFitr')
    }
  })

  it('Gregorian international days resolve', () => {
    expect(occasionKeysForJdn(gregorianToJdn(2026, 12, 25))).toContain('occasionChristmas')
    expect(occasionKeysForJdn(gregorianToJdn(2026, 3, 8))).toContain('occasionWomensDay')
  })

  it('a plain day has no occasion', () => {
    expect(occasionKeysForJdn(gregorianToJdn(2026, 11, 30))).toEqual([])
    expect(hasOccasion(gregorianToJdn(2026, 11, 30))).toBe(false)
    expect(hasOccasion(gregorianToJdn(2026, 3, 20))).toBe(true)
  })
})
