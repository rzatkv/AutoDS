// Fully offline, fully custom (اختصاصی) calendar engine — user, 2026-11-30.
//
// Zero network, zero dependencies, zero Intl for the MATH: every
// conversion is integer arithmetic over a Julian Day Number pivot, so the
// calendar works during an internet shutdown and its range is effectively
// unbounded (the Jalali breaks table covers years -61..3178; the Hijri
// tabular cycle repeats forever). Occasions are rule-based (calendar,
// month, day), so they recur every year — the dataset explicitly covers
// the required window 2016..2036 (10 years past + 10 years future) and
// beyond. Verified against Intl.DateTimeFormat (persian / islamic) as an
// oracle in src/__tests__/calendar.test.ts and in the Playwright probe.
//
// Month/weekday names and occasion strings live in the i18n translation
// files (frontend/src/i18n.ts) so they are bilingual (fa/en) and
// translatable like every other string; this module only maps keys.

import { t, type Lang } from './i18n'

export type CalendarSystem = 'jalali' | 'gregorian' | 'hijri'
export const CALENDAR_SYSTEMS: CalendarSystem[] = ['jalali', 'gregorian', 'hijri']
export const DEFAULT_CALENDAR_SYSTEM: CalendarSystem = 'jalali'

export interface CalDate { y: number; m: number; d: number }

const trunc = (a: number, b: number): number => Math.trunc(a / b)
const mod = (a: number, b: number): number => a - Math.trunc(a / b) * b

// ------------------------------------------------------------------ JDN ----
// Integer Julian Day Number: g2d(2000, 1, 1) === 2451545 (standard JDN).

export function gregorianToJdn(y: number, m: number, d: number): number {
  let jdn = trunc((y + trunc(m - 8, 6) + 100100) * 1461, 4)
    + trunc(153 * mod(m + 9, 12) + 2, 5)
    + d - 34840408
  jdn = jdn - trunc(trunc(y + 100100 + trunc(m - 8, 6), 100) * 3, 4) + 752
  return jdn
}

export function jdnToGregorian(jdn: number): CalDate {
  let j = 4 * jdn + 139361631
  j = j + trunc(trunc(4 * jdn + 183187720, 146097) * 3, 4) * 4 - 3908
  const i = trunc(mod(j, 1461), 4) * 5 + 308
  const gd = trunc(mod(i, 153), 5) + 1
  const gm = mod(trunc(i, 153), 12) + 1
  const gy = trunc(j, 1461) - 100100 + trunc(8 - gm, 6)
  return { y: gy, m: gm, d: gd }
}

export function gregorianLeap(y: number): boolean {
  return y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0)
}

export function gregorianMonthLength(y: number, m: number): number {
  return [31, gregorianLeap(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1]
}

// ---------------------------------------------------------------- Jalali ----
// jalaali algorithm (Birashk / Borkowski breaks): the leap-year cycle of
// the Solar Hijri calendar. The breaks table is the canonical one.

const JALALI_BREAKS = [
  -61, 9, 38, 199, 426, 686, 756, 818, 1111, 1181, 1210,
  1635, 2060, 2097, 2192, 2262, 2324, 2394, 2456, 3178,
]

function jalCal(jy: number): { leap: number; gy: number; march: number } {
  const bl = JALALI_BREAKS.length
  let gy = jy + 621
  let leapJ = -14
  let jp = JALALI_BREAKS[0]
  let jump = 0
  for (let i = 1; i < bl; i++) {
    const jm = JALALI_BREAKS[i]
    jump = jm - jp
    if (jy < jm) break
    leapJ += trunc(jump, 33) * 8 + trunc(mod(jump, 33), 4)
    jp = jm
  }
  let n = jy - jp
  leapJ += trunc(n, 33) * 8 + trunc(mod(n, 33) + 3, 4) // NOTE: +3 AFTER the mod (jalaali-js jalCalCore)
  if (mod(jump, 33) === 4 && jump - n === 4) leapJ += 1
  const leapG = trunc(gy, 4) - trunc((trunc(gy, 100) + 1) * 3, 4) - 150
  const march = 20 + leapJ - leapG
  if (jump - n < 6) n = n - jump + trunc(jump + 4, 33) * 33
  let leap = mod(mod(n + 1, 33) - 1, 4)
  if (leap === -1) leap = 4
  return { leap, gy, march }
}

export function jalaliLeap(y: number): boolean {
  return jalCal(y).leap === 0
}

export function jalaliMonthLength(y: number, m: number): number {
  if (m <= 6) return 31
  if (m <= 11) return 30
  return jalaliLeap(y) ? 30 : 29
}

export function jalaliToJdn(y: number, m: number, d: number): number {
  const r = jalCal(y)
  return gregorianToJdn(r.gy, 3, r.march) + (m - 1) * 31 - trunc(m, 7) * (m - 7) + d - 1
}

export function jdnToJalali(jdn: number): CalDate {
  const gy = jdnToGregorian(jdn).y
  let jy = gy - 621
  const r = jalCal(jy)
  const jdn1f = gregorianToJdn(gy, 3, r.march)
  let k = jdn - jdn1f
  let jm: number
  let jd: number
  if (k >= 0) {
    if (k <= 185) {
      jm = 1 + trunc(k, 31)
      jd = mod(k, 31) + 1
      return { y: jy, m: jm, d: jd }
    }
    k -= 186
  } else {
    jy -= 1
    k += 179
    if (r.leap === 1) k += 1
  }
  jm = 7 + trunc(k, 30)
  jd = mod(k, 30) + 1
  return { y: jy, m: jm, d: jd }
}

// ----------------------------------------------------------------- Hijri ----
// Tabular (civil) Islamic calendar, 30-year leap cycle — the same
// calendar Intl calls 'islamic'. Epoch: 1 Muharram 1 AH == JDN 1948439
// (the civil tabular epoch as Intl computes it; the astronomical
// fourmilab epoch 1948439.5 is one day later and is NOT used). All
// conversions go through the fourmilab/Calendrical-Calculations
// formulas, re-based on integer JDN: midnight JD == JDN - 0.5.
const HIJRI_EPOCH = 1948438.5

function islamicToJd(y: number, m: number, d: number): number {
  // Julian Day at midnight (.5 fraction) for the given Hijri date.
  return d + Math.ceil(29.5 * (m - 1)) + (y - 1) * 354
    + Math.floor((3 + 11 * y) / 30) + HIJRI_EPOCH - 1
}

export function hijriToJdn(y: number, m: number, d: number): number {
  return Math.round(islamicToJd(y, m, d) + 0.5)
}

export function jdnToHijri(jdn: number): CalDate {
  const jd = jdn - 0.5
  const j = Math.floor(jd) + 0.5
  const y = Math.floor((30 * (j - HIJRI_EPOCH) + 10646) / 10631)
  const m = Math.min(12, Math.ceil((j - (29 + islamicToJd(y, 1, 1))) / 29.5) + 1)
  const d = Math.floor(j - islamicToJd(y, m, 1)) + 1
  return { y, m, d }
}

export function hijriLeap(y: number): boolean {
  return ((11 * y + 14) % 30) < 11
}

export function hijriMonthLength(y: number, m: number): number {
  if (m === 12) return hijriLeap(y) ? 30 : 29
  return m % 2 === 1 ? 30 : 29
}

// -------------------------------------------------------------- generic ----

export function monthLength(system: CalendarSystem, y: number, m: number): number {
  if (system === 'jalali') return jalaliMonthLength(y, m)
  if (system === 'hijri') return hijriMonthLength(y, m)
  return gregorianMonthLength(y, m)
}

export function isLeap(system: CalendarSystem, y: number): boolean {
  if (system === 'jalali') return jalaliLeap(y)
  if (system === 'hijri') return hijriLeap(y)
  return gregorianLeap(y)
}

export function toJdn(system: CalendarSystem, date: CalDate): number {
  if (system === 'jalali') return jalaliToJdn(date.y, date.m, date.d)
  if (system === 'hijri') return hijriToJdn(date.y, date.m, date.d)
  return gregorianToJdn(date.y, date.m, date.d)
}

export function fromJdn(system: CalendarSystem, jdn: number): CalDate {
  if (system === 'jalali') return jdnToJalali(jdn)
  if (system === 'hijri') return jdnToHijri(jdn)
  return jdnToGregorian(jdn)
}

export function convertDate(date: CalDate, from: CalendarSystem, to: CalendarSystem): CalDate {
  if (from === to) return { ...date }
  return fromJdn(to, toJdn(from, date))
}

export function isValidDate(system: CalendarSystem, date: CalDate): boolean {
  if (!Number.isInteger(date.y) || !Number.isInteger(date.m) || !Number.isInteger(date.d)) return false
  if (date.m < 1 || date.m > 12 || date.d < 1) return false
  if (date.y < 1 || date.y > 3000) return false
  return date.d <= monthLength(system, date.y, date.m)
}

/** Weekday of a JDN: 0 = Sunday .. 6 = Saturday (JDN 2451545 was a Saturday). */
export function weekdayOfJdn(jdn: number): number {
  return mod(jdn + 1, 7)
}

export function todayJdn(): number {
  const now = new Date()
  return gregorianToJdn(now.getFullYear(), now.getMonth() + 1, now.getDate())
}

export function todayIn(system: CalendarSystem): CalDate {
  return fromJdn(system, todayJdn())
}

// ------------------------------------------------------------ month grid ----

export interface GridCell {
  jdn: number
  date: CalDate // in the grid's system
  inMonth: boolean
}

/** 42 cells (6 weeks × 7 days), week starting Saturday — the Iranian week. */
export function monthGrid(system: CalendarSystem, y: number, m: number): GridCell[] {
  const firstJdn = toJdn(system, { y, m, d: 1 })
  // Days since Saturday: weekday 6 (Sat) -> 0, 0 (Sun) -> 1, ... 5 (Fri) -> 6.
  // NOTE: do NOT use the trunc-based mod() here — weekday-6 goes negative
  // for Sun..Fri and mod() returns a negative offset (grid started 6 days
  // late: Azar 1405 opened on the 7th instead of the 1st).
  const offset = (weekdayOfJdn(firstJdn) + 1) % 7
  const cells: GridCell[] = []
  for (let i = 0; i < 42; i++) {
    const jdn = firstJdn - offset + i
    const date = fromJdn(system, jdn)
    cells.push({ jdn, date, inMonth: date.y === y && date.m === m })
  }
  return cells
}

export function shiftMonth(y: number, m: number, delta: number): { y: number; m: number } {
  const total = (y * 12 + (m - 1)) + delta
  return { y: Math.floor(total / 12), m: (total % 12) + 1 }
}

// ---------------------------------------------------------------- names ----

const FA_DIGITS = '۰۱۲۳۴۵۶۷۸۹'
export function toLocaleDigits(value: number | string, lang: Lang): string {
  const s = String(value)
  if (lang !== 'fa') return s
  return s.replace(/[0-9]/g, (ch) => FA_DIGITS[Number(ch)])
}

/** The reverse of toLocaleDigits: Persian digits (۰-۹) and Arabic-Indic
 * digits (٠-٩) back to Latin (0-9), so numbers typed on a Persian or
 * Arabic keyboard parse like Latin ones. The date converter (and any
 * other numeric input) must accept them: a Persian user types ۱۴۰۵,
 * and Number('۱۴۰۵') is NaN, so without this the converter rejects a
 * perfectly valid date as "invalid" (live-check defect, 2026-12-01). */
export function toLatinDigits(value: string): string {
  return String(value)
    .replace(/[۰-۹]/g, (ch) => String(ch.charCodeAt(0) - 0x06f0))
    .replace(/[٠-٩]/g, (ch) => String(ch.charCodeAt(0) - 0x0660))
}

const MONTH_KEYS: Record<CalendarSystem, string[]> = {
  jalali: ['monthJalali1', 'monthJalali2', 'monthJalali3', 'monthJalali4', 'monthJalali5', 'monthJalali6', 'monthJalali7', 'monthJalali8', 'monthJalali9', 'monthJalali10', 'monthJalali11', 'monthJalali12'],
  gregorian: ['monthGregorian1', 'monthGregorian2', 'monthGregorian3', 'monthGregorian4', 'monthGregorian5', 'monthGregorian6', 'monthGregorian7', 'monthGregorian8', 'monthGregorian9', 'monthGregorian10', 'monthGregorian11', 'monthGregorian12'],
  hijri: ['monthHijri1', 'monthHijri2', 'monthHijri3', 'monthHijri4', 'monthHijri5', 'monthHijri6', 'monthHijri7', 'monthHijri8', 'monthHijri9', 'monthHijri10', 'monthHijri11', 'monthHijri12'],
}

export function monthName(system: CalendarSystem, m: number, lang: Lang): string {
  return t(lang, MONTH_KEYS[system][m - 1] as Parameters<typeof t>[1])
}

/** Short weekday names, Saturday-first: ش ی د س چ پ ج / Sa Su Mo Tu We Th Fr. */
const WEEKDAY_KEYS = ['weekdaySat', 'weekdaySun', 'weekdayMon', 'weekdayTue', 'weekdayWed', 'weekdayThu', 'weekdayFri']

export function weekdayNames(lang: Lang): string[] {
  return WEEKDAY_KEYS.map((k) => t(lang, k as Parameters<typeof t>[1]))
}

/** "۹ آذر ۱۴۰۵" / "9 Azar 1405" — day + month name + year, localized digits. */
export function formatCalDate(system: CalendarSystem, date: CalDate, lang: Lang): string {
  return `${toLocaleDigits(date.d, lang)} ${monthName(system, date.m, lang)} ${toLocaleDigits(date.y, lang)}`
}

/** Compact "1405-09-09" / "2026-11-30" (Latin digits, zero-padded). */
export function formatCalDateIso(date: CalDate): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${date.y}-${p(date.m)}-${p(date.d)}`
}

// -------------------------------------------------------------- occasions ----
// Rule-based dataset: (system, month, day) -> i18n key. Rules recur every
// year, so the window 2016..2036 (and beyond) is covered by construction;
// the probe enumerates every year in the window and asserts each family
// resolves. Strings live in the i18n files (fa/en).

export interface OccasionRule { system: CalendarSystem; m: number; d: number; key: string }

export const OCCASIONS: OccasionRule[] = [
  // Shamsi — Iranian official holidays and occasions.
  { system: 'jalali', m: 1, d: 1, key: 'occasionNowruz' },
  { system: 'jalali', m: 1, d: 2, key: 'occasionNowruz' },
  { system: 'jalali', m: 1, d: 3, key: 'occasionNowruz' },
  { system: 'jalali', m: 1, d: 4, key: 'occasionNowruz' },
  { system: 'jalali', m: 1, d: 12, key: 'occasionRepublicDay' },
  { system: 'jalali', m: 1, d: 13, key: 'occasionSizdahBedar' },
  { system: 'jalali', m: 3, d: 14, key: 'occasionKhomeiniPassing' },
  { system: 'jalali', m: 3, d: 15, key: 'occasionKhordad15' },
  { system: 'jalali', m: 11, d: 22, key: 'occasionRevolutionDay' },
  { system: 'jalali', m: 12, d: 29, key: 'occasionOilDay' },
  // Hijri — Islamic occasions.
  { system: 'hijri', m: 1, d: 1, key: 'occasionHijriNewYear' },
  { system: 'hijri', m: 1, d: 9, key: 'occasionTasua' },
  { system: 'hijri', m: 1, d: 10, key: 'occasionAshura' },
  { system: 'hijri', m: 2, d: 20, key: 'occasionArbaeen' },
  { system: 'hijri', m: 2, d: 28, key: 'occasionProphetPassing' },
  { system: 'hijri', m: 3, d: 17, key: 'occasionProphetBirth' },
  { system: 'hijri', m: 7, d: 13, key: 'occasionAliBirth' },
  { system: 'hijri', m: 7, d: 27, key: 'occasionMabath' },
  { system: 'hijri', m: 8, d: 15, key: 'occasionMahdiBirth' },
  { system: 'hijri', m: 9, d: 1, key: 'occasionRamadanStart' },
  { system: 'hijri', m: 9, d: 19, key: 'occasionQadr19' },
  { system: 'hijri', m: 9, d: 21, key: 'occasionQadr21' },
  { system: 'hijri', m: 9, d: 23, key: 'occasionQadr23' },
  { system: 'hijri', m: 10, d: 1, key: 'occasionEidFitr' },
  { system: 'hijri', m: 12, d: 10, key: 'occasionEidAdha' },
  { system: 'hijri', m: 12, d: 18, key: 'occasionGhadir' },
  // Gregorian — major international days.
  { system: 'gregorian', m: 1, d: 1, key: 'occasionGregNewYear' },
  { system: 'gregorian', m: 3, d: 8, key: 'occasionWomensDay' },
  { system: 'gregorian', m: 4, d: 22, key: 'occasionEarthDay' },
  { system: 'gregorian', m: 5, d: 1, key: 'occasionLabourDay' },
  { system: 'gregorian', m: 6, d: 5, key: 'occasionEnvironmentDay' },
  { system: 'gregorian', m: 10, d: 24, key: 'occasionUNDay' },
  { system: 'gregorian', m: 12, d: 10, key: 'occasionHumanRightsDay' },
  { system: 'gregorian', m: 12, d: 25, key: 'occasionChristmas' },
]

/** i18n keys of the occasions on a given day (any system — a day can
 * carry occasions from several calendars at once). */
export function occasionKeysForJdn(jdn: number): string[] {
  const keys: string[] = []
  for (const system of CALENDAR_SYSTEMS) {
    const date = fromJdn(system, jdn)
    for (const rule of OCCASIONS) {
      if (rule.system === system && rule.m === date.m && rule.d === date.d) {
        if (!keys.includes(rule.key)) keys.push(rule.key)
      }
    }
  }
  return keys
}

export function hasOccasion(jdn: number): boolean {
  return occasionKeysForJdn(jdn).length > 0
}

// ------------------------------------------------- verification handle ----
// Read-only pure functions exposed for the Playwright verification probe
// (conversion sweep vs Intl across 2016..2036, offline checks). No data,
// no network, no side effects.
if (typeof window !== 'undefined') {
  (window as unknown as { __autodsCalendar: unknown }).__autodsCalendar = {
    gregorianToJdn,
    jdnToGregorian,
    jalaliToJdn,
    jdnToJalali,
    hijriToJdn,
    jdnToHijri,
    convertDate,
    monthLength,
    isValidDate,
    occasionKeysForJdn,
    todayJdn,
  }
}
