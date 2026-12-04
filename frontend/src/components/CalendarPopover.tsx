// Header calendar popover (user, 2026-11-30): a small dropdown anchored
// under a calendar button immediately LEFT of the bell — NOT a page, NOT
// navigation. Opens in place like the notifications dropdown and closes
// on outside click, Escape, or toggling the button. Fully offline and
// custom (اختصاصی): every conversion and occasion comes from the bundled
// calendar.ts engine — no fetch, no CDN, no Intl in the app code. The
// panel is portaled to document.body and positioned from the button rect
// (same as NotificationsBell — the topbar's backdrop-filter makes it the
// containing block for fixed descendants).
import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react'
import { useApp } from '../context'
import { t } from '../i18n'
import './calendar-popover.css'
import {
  CALENDAR_SYSTEMS,
  convertDate,
  formatCalDate,
  formatCalDateIso,
  fromJdn,
  hasOccasion,
  isValidDate,
  monthGrid,
  monthName,
  occasionKeysForJdn,
  shiftMonth,
  toJdn,
  toLatinDigits,
  toLocaleDigits,
  todayIn,
  todayJdn,
  weekdayNames,
  type CalDate,
  type CalendarSystem,
} from '../calendar'

const PANEL_WIDTH = 340

export function CalendarButton() {
  const { lang, dir, calendarSystem, setCalendarSystem } = useApp()
  const [open, setOpen] = useState(false)
  const [view, setView] = useState<{ y: number; m: number }>(() => {
    const today = todayIn(calendarSystem)
    return { y: today.y, m: today.m }
  })
  const [selectedJdn, setSelectedJdn] = useState<number>(() => todayJdn())
  const [converterSource, setConverterSource] = useState<CalendarSystem>(calendarSystem)
  const [convYear, setConvYear] = useState('')
  const [convMonth, setConvMonth] = useState('')
  const [convDay, setConvDay] = useState('')
  const [convError, setConvError] = useState(false)
  const btnRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const wrapperRef = useRef<HTMLDivElement>(null)
  const [panelStyle, setPanelStyle] = useState<CSSProperties | null>(null)

  const today = todayJdn()
  const cells = monthGrid(calendarSystem, view.y, view.m)
  const selected = fromJdn(calendarSystem, selectedJdn)
  const occasionKeys = occasionKeysForJdn(selectedJdn)

  // Round 17 group B, item 1: the view (year/month) is local state
  // initialized once from the calendar system at mount, so a switch
  // made OUTSIDE the popover — the Settings > General chips call the
  // same context.setCalendarSystem — left `view` in the OLD system
  // while the title renders monthName() in the NEW one: a stale mixed
  // title like «سپتامبر ۱۴۰۵» (Gregorian month, Jalali year) until a
  // reload. Re-anchor the view (and the converter source, which was
  // also initialized once) on the selected day whenever the system
  // changes from outside. The ref guard keeps this from resetting the
  // view when the user navigates months inside the popover; the
  // popover's own switchSystem already re-anchors before the context
  // update lands, so the effect is a no-op for it.
  const prevSystemRef = useRef(calendarSystem)
  useEffect(() => {
    if (prevSystemRef.current === calendarSystem) return
    prevSystemRef.current = calendarSystem
    const nextView = fromJdn(calendarSystem, selectedJdn)
    setView({ y: nextView.y, m: nextView.m })
    setConverterSource(calendarSystem)
  }, [calendarSystem, selectedJdn])

  // Position the portaled panel under the button, clamped in the viewport.
  // ROOT CAUSE (round 3, item 15; user report, 2026-12-01 ~11:17): the
  // panel's height cap was a fixed `max-height: 80vh` in styles.css,
  // which accounts for neither the panel's top offset (button bottom +
  // 8px) nor the mobile browser chrome — `vh` is the LARGE viewport, so
  // with the URL bar shown the panel's bottom (the date converter and
  // its results) extended past the VISIBLE viewport on short phones
  // (measured: converter button bottom 663px in a 640px-tall viewport
  // at 412px and 360px wide; the back-to-today button lives in the
  // header, so it stayed visible). The only way down was internal
  // scrolling, which the user reports does not work on their phone. So the cap is now computed
  // from the visual viewport (window.innerHeight) minus the panel's
  // actual top, and the phone layout is compacted (see
  // calendar-popover.css) so the converter fits without scrolling at
  // 640px-tall viewports; internal scrolling stays as the fallback for
  // taller content (occasion lists, converter results).
  useEffect(() => {
    if (!open) return
    const place = () => {
      const btn = btnRef.current
      if (!btn) return
      const rect = btn.getBoundingClientRect()
      const width = Math.min(PANEL_WIDTH, window.innerWidth - 16)
      const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8))
      const top = rect.bottom + 8
      const maxHeight = Math.max(240, window.innerHeight - top - 8)
      setPanelStyle({ left: `${left}px`, top: `${top}px`, width: `${width}px`, maxHeight: `${maxHeight}px` })
    }
    place()
    window.addEventListener('resize', place)
    return () => window.removeEventListener('resize', place)
  }, [open])

  // Dismiss on outside tap / Escape (same pattern as NotificationsBell).
  useEffect(() => {
    if (!open) return
    const onDown = (event: MouseEvent) => {
      const target = event.target as Node
      if (wrapperRef.current?.contains(target)) return
      if (panelRef.current?.contains(target)) return
      setOpen(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [open ])

  const switchSystem = (next: CalendarSystem) => {
    if (next === calendarSystem) return
    // Keep the same physical day selected and show ITS month in the new
    // system, so the selected day stays visible in the grid (anchoring
    // on the viewed month's 1st can land a month away from the selection).
    const nextView = fromJdn(next, selectedJdn)
    setView({ y: nextView.y, m: nextView.m })
    setCalendarSystem(next)
  }

  const goToday = () => {
    const now = todayIn(calendarSystem)
    setView({ y: now.y, m: now.m })
    setSelectedJdn(todayJdn())
  }

  const shift = (delta: number) => {
    const next = shiftMonth(view.y, view.m, delta)
    setView(next)
  }

  const selectCell = (jdn: number, inMonth: boolean, date: CalDate) => {
    setSelectedJdn(jdn)
    if (!inMonth) setView({ y: date.y, m: date.m })
  }

  // --- date converter (user, 2026-11-30): any system to any system;
  // converting jumps the grid to the entered date and selects it.
  // Persian/Arabic digits are accepted (live-check defect, 2026-12-01:
  // ۱۴۰۵/۹/۹ was rejected as invalid because Number('۱۴۰۵') is NaN).
  const parsedConv = (): CalDate | null => {
    if (!convYear.trim() || !convMonth.trim() || !convDay.trim()) return null
    const y = Number(toLatinDigits(convYear.trim()))
    const m = Number(toLatinDigits(convMonth.trim()))
    const d = Number(toLatinDigits(convDay.trim()))
    if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return null
    return { y, m, d }
  }
  const convInput = parsedConv()
  const convValid = convInput !== null && isValidDate(converterSource, convInput)
  const convResults = convValid && convInput
    ? CALENDAR_SYSTEMS.filter((s) => s !== converterSource).map((s) => ({
        system: s,
        date: convertDate(convInput, converterSource, s),
      }))
    : []
  const doConvert = () => {
    if (!convValid || !convInput) {
      // Invalid (or empty) input: clear inline error, no jump, no crash.
      setConvError(true)
      return
    }
    setConvError(false)
    const jdn = toJdn(converterSource, convInput)
    const inCurrent = fromJdn(calendarSystem, jdn)
    setSelectedJdn(jdn)
    setView({ y: inCurrent.y, m: inCurrent.m })
  }

  const prevIcon = dir === 'rtl' ? <ChevronRight size={18} /> : <ChevronLeft size={18} />
  const nextIcon = dir === 'rtl' ? <ChevronLeft size={18} /> : <ChevronRight size={18} />

  return (
    <div className="cal-wrap" ref={wrapperRef}>
      <button
        type="button"
        data-testid="calendar-button"
        className="cal-btn"
        ref={btnRef}
        aria-label={t(lang, 'calendar')}
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <CalendarDays size={20} />
      </button>
      {open && createPortal(
        <div
          className="cal-panel"
          role="dialog"
          aria-label={t(lang, 'calendar')}
          ref={panelRef}
          data-testid="calendar-popover"
          style={panelStyle || undefined}
        >
          <div className="cal-head">
            <button type="button" data-testid="calendar-prev" className="cal-nav-btn" aria-label={t(lang, 'prevMonth')} onClick={() => shift(-1)}>
              {prevIcon}
            </button>
            <strong data-testid="calendar-title" className="cal-title">
              {monthName(calendarSystem, view.m, lang)} {toLocaleDigits(view.y, lang)}
            </strong>
            <button type="button" data-testid="calendar-next" className="cal-nav-btn" aria-label={t(lang, 'nextMonth')} onClick={() => shift(1)}>
              {nextIcon}
            </button>
            <button type="button" data-testid="calendar-today" className="cal-today-btn" onClick={goToday}>
              {t(lang, 'calendarToday')}
            </button>
          </div>
          <div className="cal-systems" role="group" aria-label={t(lang, 'calendarSystem')}>
            {CALENDAR_SYSTEMS.map((system) => (
              <button
                key={system}
                type="button"
                data-testid={`calendar-system-${system}`}
                className={`cal-chip${system === calendarSystem ? ' active' : ''}`}
                aria-pressed={system === calendarSystem}
                onClick={() => switchSystem(system)}
              >
                {t(lang, system)}
              </button>
            ))}
          </div>
          <div className="cal-weekdays">
            {weekdayNames(lang).map((name, i) => (
              <span key={i} className="cal-weekday">{name}</span>
            ))}
          </div>
          <div className="cal-grid">
            {cells.map((cell) => {
              const isToday = cell.jdn === today
              const isSelected = cell.jdn === selectedJdn
              return (
                <button
                  key={cell.jdn}
                  type="button"
                  data-testid={`calendar-day-${formatCalDateIso(cell.date)}`}
                  data-jdn={cell.jdn}
                  className={[
                    'cal-day',
                    cell.inMonth ? '' : ' out',
                    isToday ? ' today' : '',
                    isSelected ? ' selected' : '',
                    hasOccasion(cell.jdn) ? ' occasion' : '',
                  ].join('')}
                  aria-label={formatCalDate(calendarSystem, cell.date, lang)}
                  onClick={() => selectCell(cell.jdn, cell.inMonth, cell.date)}
                >
                  {toLocaleDigits(cell.date.d, lang)}
                  {hasOccasion(cell.jdn) && <span className="cal-dot" aria-hidden="true" />}
                </button>
              )
            })}
          </div>
          <div className="cal-occasions" data-testid="calendar-occasions">
            <strong>{formatCalDate(calendarSystem, selected, lang)}</strong>
            {occasionKeys.length === 0 ? (
              <p className="cal-no-occasion">{t(lang, 'noOccasions')}</p>
            ) : (
              <ul>
                {occasionKeys.map((key) => (
                  <li key={key}>{t(lang, key as Parameters<typeof t>[1])}</li>
                ))}
              </ul>
            )}
          </div>
          <div className="cal-converter">
            <strong className="cal-converter-title">{t(lang, 'converter')}</strong>
            <div className="cal-systems" role="group" aria-label={t(lang, 'converterSource')}>
              {CALENDAR_SYSTEMS.map((system) => (
                <button
                  key={system}
                  type="button"
                  data-testid={`calendar-converter-source-${system}`}
                  className={`cal-chip${system === converterSource ? ' active' : ''}`}
                  aria-pressed={system === converterSource}
                  onClick={() => { setConverterSource(system); setConvError(false) }}
                >
                  {t(lang, system)}
                </button>
              ))}
            </div>
            <div className="cal-converter-inputs">
              <label>
                <span>{t(lang, 'converterYear')}</span>
                <input
                  type="text"
                  inputMode="numeric"
                  data-testid="calendar-converter-year"
                  value={convYear}
                  onChange={(e) => { setConvYear(e.target.value); setConvError(false) }}
                  onKeyDown={(e) => { if (e.key === 'Enter') doConvert() }}
                  placeholder="1405"
                />
              </label>
              <label>
                <span>{t(lang, 'converterMonth')}</span>
                <input
                  type="text"
                  inputMode="numeric"
                  data-testid="calendar-converter-month"
                  value={convMonth}
                  onChange={(e) => { setConvMonth(e.target.value); setConvError(false) }}
                  onKeyDown={(e) => { if (e.key === 'Enter') doConvert() }}
                  placeholder="9"
                />
              </label>
              <label>
                <span>{t(lang, 'converterDay')}</span>
                <input
                  type="text"
                  inputMode="numeric"
                  data-testid="calendar-converter-day"
                  value={convDay}
                  onChange={(e) => { setConvDay(e.target.value); setConvError(false) }}
                  onKeyDown={(e) => { if (e.key === 'Enter') doConvert() }}
                  placeholder="9"
                />
              </label>
              <button type="button" data-testid="calendar-convert" className="cal-convert-btn" onClick={doConvert}>
                {t(lang, 'convert')}
              </button>
            </div>
            {convError && (
              <p className="cal-error" data-testid="calendar-converter-error" role="alert">
                {t(lang, 'converterInvalid')}
              </p>
            )}
            {convResults.length > 0 && (
              <ul className="cal-converter-results">
                {convResults.map(({ system, date }) => (
                  <li key={system} data-testid={`calendar-converter-result-${system}`}>
                    <span>{t(lang, system)}: </span>
                    <strong>{formatCalDate(system, date, lang)}</strong>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>,
        document.body,
      )}
    </div>
  )
}
