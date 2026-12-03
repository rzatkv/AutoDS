// Shared date picker (user, 2026-12-02): EVERY date field in the
// AutoDS panel opens a beautiful calendar picker with a
// Shamsi/Gregorian/Hijri switch, default Shamsi. The user enters in
// Shamsi (or the selected system) but the value is STORED in the DB as
// Gregorian; display everywhere follows the per-admin setting (default
// Shamsi). Conversions are fully OFFLINE, bundled locally, 10+ years
// past/future — this component reuses the tested calendar.ts engine
// (JDN-based: jalali/gregorian/hijri, monthGrid Saturday-first) and the
// per-admin calendar_system setting from calendarPrefs.ts; it does NOT
// reimplement conversions and does NOT modify the header calendar
// popover (CalendarPopover.tsx), which is a separate, read-only
// calendar — this one is for date INPUT fields.
//
// Contract:
// - `value` is a Gregorian ISO date ('YYYY-MM-DD') or '' — the storage
//   format. `onChange` always emits a Gregorian ISO string (or '').
// - The typed/displayed value shows in the picker's current system
//   (default: the admin's calendar_system, default Jalali). The system
//   switch inside the popup is LOCAL to this picker: it changes what
//   the user sees and types, never the admin's saved setting and never
//   the stored value.
// - Typing accepts Persian/Arabic digits (via toLatinDigits) in
//   YYYY-MM-DD form; an invalid or impossible date is rejected with an
//   inline error and onChange is NOT called for it.
// - "Back to today" selects today (emits its Gregorian ISO) and closes.
// - The popup is portaled to document.body and positioned under the
//   input (same pattern as CalendarPopover); it closes on selection,
//   outside click, or Escape, and is not rendered at all while closed,
//   so it never covers text or blocks clicks when closed.
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react'
import { dirFor, isValidIsoDate, t, type Lang } from '../i18n'
import { getStoredCalendarSystem } from '../calendarPrefs'
import {
  CALENDAR_SYSTEMS,
  convertDate,
  formatCalDate,
  formatCalDateIso,
  fromJdn,
  gregorianToJdn,
  isValidDate,
  monthGrid,
  monthName,
  shiftMonth,
  toLatinDigits,
  toLocaleDigits,
  todayIn,
  todayJdn,
  weekdayNames,
  type CalDate,
  type CalendarSystem,
} from '../calendar'
import './date-picker.css'

const PANEL_WIDTH = 320

export interface DatePickerProps {
  /** Stored value: Gregorian ISO date 'YYYY-MM-DD', or '' for empty. */
  value: string
  /** Always called with a Gregorian ISO date ('YYYY-MM-DD') or ''. */
  onChange: (iso: string) => void
  lang: Lang
  /** Passed to the <input> id so a page <label htmlFor> can pair with it. */
  id?: string
  /** Base testid: the input itself; popup parts are `${testId}-popup`,
   *  `${testId}-title`, `${testId}-system-jalali|gregorian|hijri`,
   *  `${testId}-day-<gregorian-ISO>`, `${testId}-prev|next|today`,
   *  `${testId}-toggle`, `${testId}-error`. Pages keep their existing
   *  testids by passing them here (e.g. testId="report-from"). */
  testId?: string
  /** Accessible name for the input and the calendar button. */
  ariaLabel?: string
  placeholder?: string
  disabled?: boolean
  /** Inclusive bounds, Gregorian ISO dates. Days outside are disabled. */
  min?: string
  max?: string
  /** Picker system to start in; default is the admin's saved
   * calendar_system (default Jalali). */
  initialSystem?: CalendarSystem
  /** Text direction; default is dirFor(lang) (fa -> rtl). */
  dir?: 'rtl' | 'ltr'
}

const pad2 = (n: number): string => String(n).padStart(2, '0')

/** 'YYYY-MM-DD' in the given system, with localized digits
 * (fa -> Persian digits, en -> Latin) — the typed/displayed form. */
function formatTypedDate(date: CalDate, lang: Lang): string {
  return [
    toLocaleDigits(date.y, lang),
    toLocaleDigits(pad2(date.m), lang),
    toLocaleDigits(pad2(date.d), lang),
  ].join('-')
}

/** Display text for a stored Gregorian ISO value in the picker system. */
function displayForValue(value: string, system: CalendarSystem, lang: Lang): string {
  if (!isValidIsoDate(value)) return ''
  const [y, m, d] = value.split('-').map(Number)
  return formatTypedDate(convertDate({ y, m, d }, 'gregorian', system), lang)
}

/** Parse a typed 'YYYY-MM-DD' (Persian/Arabic digits accepted) in the
 * picker's system; null when the shape or the date is impossible
 * (month 13, day 31 of a 30-day month, …). */
export function parseTypedDate(text: string, system: CalendarSystem): CalDate | null {
  const latin = toLatinDigits(text.trim())
  const match = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(latin)
  if (!match) return null
  const date = { y: Number(match[1]), m: Number(match[2]), d: Number(match[3]) }
  return isValidDate(system, date) ? date : null
}

/** Gregorian ISO for a CalDate in any system (the storage format). */
export function toGregorianIso(date: CalDate, system: CalendarSystem): string {
  return formatCalDateIso(convertDate(date, system, 'gregorian'))
}

export function DatePicker({
  value,
  onChange,
  lang,
  id,
  testId = 'date-picker',
  ariaLabel,
  placeholder,
  disabled = false,
  min,
  max,
  initialSystem,
  dir,
}: DatePickerProps) {
  const resolvedDir = dir ?? dirFor(lang)
  const [system, setSystem] = useState<CalendarSystem>(
    () => initialSystem ?? getStoredCalendarSystem(),
  )
  const selectedJdn = useMemo(() => {
    if (!isValidIsoDate(value)) return null
    const [y, m, d] = value.split('-').map(Number)
    return gregorianToJdn(y, m, d)
  }, [value])
  const [view, setView] = useState<{ y: number; m: number }>(() => {
    const base = selectedJdn !== null ? fromJdn(system, selectedJdn) : todayIn(system)
    return { y: base.y, m: base.m }
  })
  const [open, setOpen] = useState(false)
  const [text, setText] = useState(() => displayForValue(value, system, lang))
  const [error, setError] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const [panelStyle, setPanelStyle] = useState<CSSProperties | null>(null)

  const today = todayJdn()
  const cells = monthGrid(system, view.y, view.m)
  const minJdn = useMemo(() => {
    if (!min || !isValidIsoDate(min)) return null
    const [y, m, d] = min.split('-').map(Number)
    return gregorianToJdn(y, m, d)
  }, [min])
  const maxJdn = useMemo(() => {
    if (!max || !isValidIsoDate(max)) return null
    const [y, m, d] = max.split('-').map(Number)
    return gregorianToJdn(y, m, d)
  }, [max])
  const isDisabledDay = (jdn: number): boolean =>
    (minJdn !== null && jdn < minJdn) || (maxJdn !== null && jdn > maxJdn)

  // Keep the typed text in sync with the stored value (and with a
  // system switch) — but never while the user is typing in the field.
  useEffect(() => {
    if (document.activeElement !== inputRef.current) {
      setText(displayForValue(value, system, lang))
      setError(false)
    }
  }, [value, system, lang])

  // Never emit the same value twice in a row: a commit right after a
  // live-commit (typing the last digit, then Enter/blur) must not call
  // onChange again while the parent still holds the old prop.
  const lastEmittedRef = useRef(value)
  useEffect(() => {
    lastEmittedRef.current = value
  }, [value])
  const emit = (iso: string) => {
    if (iso === lastEmittedRef.current) return
    lastEmittedRef.current = iso
    onChange(iso)
  }

  // Position the portaled popup under the input, clamped in the viewport
  // (same pattern as CalendarPopover).
  useEffect(() => {
    if (!open) return
    const place = () => {
      const input = inputRef.current
      if (!input) return
      const rect = input.getBoundingClientRect()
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

  // Dismiss on outside tap / Escape (same pattern as CalendarPopover).
  useEffect(() => {
    if (!open) return
    const onDown = (event: MouseEvent) => {
      const target = event.target as Node
      if (wrapRef.current?.contains(target)) return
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
  }, [open])

  /** Commit the typed text: empty clears, a valid date emits its
   * Gregorian ISO, anything else is rejected with an inline error. */
  const commit = (nextText: string): boolean => {
    const trimmed = nextText.trim()
    if (trimmed === '') {
      setError(false)
      setText('')
      emit('')
      return true
    }
    const parsed = parseTypedDate(trimmed, system)
    if (!parsed) {
      setError(true)
      return false
    }
    const iso = toGregorianIso(parsed, system)
    setError(false)
    setText(displayForValue(iso, system, lang))
    emit(iso)
    return true
  }

  const selectJdn = (jdn: number) => {
    if (isDisabledDay(jdn)) return
    const greg = fromJdn('gregorian', jdn)
    const iso = formatCalDateIso(greg)
    setError(false)
    setText(displayForValue(iso, system, lang))
    emit(iso)
    setOpen(false)
  }

  const switchSystem = (next: CalendarSystem) => {
    if (next === system) return
    // Keep the same physical day and show ITS month in the new system,
    // so the selected day stays visible in the grid. The typed text is
    // re-rendered in the new system right away (the sync effect above
    // skips while the input is focused, and a switch is a deliberate
    // user action, not typing to protect).
    const anchor = selectedJdn ?? today
    const nextView = fromJdn(next, anchor)
    setSystem(next)
    setView({ y: nextView.y, m: nextView.m })
    setText(displayForValue(value, next, lang))
    setError(false)
  }

  const goToday = () => {
    const now = todayIn(system)
    setView({ y: now.y, m: now.m })
    selectJdn(today)
  }

  const shift = (delta: number) => {
    setView((prev) => shiftMonth(prev.y, prev.m, delta))
  }

  const openPopup = () => {
    if (disabled) return
    // Re-anchor the view on the stored value (or today) each time the
    // popup opens, so a stale view never greets the user.
    const base = selectedJdn !== null ? fromJdn(system, selectedJdn) : todayIn(system)
    setView({ y: base.y, m: base.m })
    setOpen(true)
  }

  const prevIcon = resolvedDir === 'rtl' ? <ChevronRight size={18} /> : <ChevronLeft size={18} />
  const nextIcon = resolvedDir === 'rtl' ? <ChevronLeft size={18} /> : <ChevronRight size={18} />
  const selected = selectedJdn !== null ? fromJdn(system, selectedJdn) : null
  const effectivePlaceholder = placeholder ?? formatTypedDate(todayIn(system), lang)

  return (
    <div className="dp-wrap" ref={wrapRef} dir={resolvedDir}>
      <input
        ref={inputRef}
        id={id}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        data-testid={testId}
        className="dp-input"
        value={text}
        disabled={disabled}
        placeholder={effectivePlaceholder}
        aria-label={ariaLabel}
        aria-invalid={error || undefined}
        onChange={(event) => {
          setText(event.target.value)
          // Live-commit only a complete, valid date; a half-typed date
          // stays as text (no error while typing) until blur/Enter.
          // Clearing the field emits '' at once (a cleared filter must
          // clear without waiting for blur).
          if (event.target.value.trim() === '') {
            setError(false)
            emit('')
          } else {
            const parsed = parseTypedDate(event.target.value, system)
            if (parsed) {
              setError(false)
              emit(toGregorianIso(parsed, system))
            }
          }
        }}
        onFocus={openPopup}
        onBlur={() => {
          // Blur: a complete-but-invalid date reverts to the stored
          // value with the error kept visible; a valid one commits.
          if (text.trim() !== '' && !parseTypedDate(text, system)) {
            setText(displayForValue(value, system, lang))
            setError(true)
            return
          }
          commit(text)
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault()
            if (commit(text)) setOpen(false)
          }
        }}
      />
      <button
        type="button"
        data-testid={`${testId}-toggle`}
        className="dp-toggle"
        aria-label={t(lang, 'datePickerOpen')}
        aria-expanded={open}
        disabled={disabled}
        tabIndex={-1}
        onClick={() => {
          // Closing must NOT refocus the input: focus fires onFocus ->
          // openPopup and would reopen the popup we just closed.
          if (open) {
            setOpen(false)
          } else {
            openPopup()
            inputRef.current?.focus()
          }
        }}
      >
        <CalendarDays size={18} />
      </button>
      {error && (
        <p className="dp-error" data-testid={`${testId}-error`} role="alert">
          {t(lang, 'datePickerInvalid')}
        </p>
      )}
      {open && createPortal(
        <div
          className="cal-panel dp-panel"
          role="dialog"
          aria-label={ariaLabel ?? t(lang, 'datePickerOpen')}
          ref={panelRef}
          data-testid={`${testId}-popup`}
          style={panelStyle || undefined}
        >
          <div className="cal-head">
            <button type="button" data-testid={`${testId}-prev`} className="cal-nav-btn" aria-label={t(lang, 'prevMonth')} onClick={() => shift(-1)}>
              {prevIcon}
            </button>
            <strong data-testid={`${testId}-title`} className="cal-title">
              {monthName(system, view.m, lang)} {toLocaleDigits(view.y, lang)}
            </strong>
            <button type="button" data-testid={`${testId}-next`} className="cal-nav-btn" aria-label={t(lang, 'nextMonth')} onClick={() => shift(1)}>
              {nextIcon}
            </button>
            <button type="button" data-testid={`${testId}-today`} className="cal-today-btn" onClick={goToday}>
              {t(lang, 'calendarToday')}
            </button>
          </div>
          <div className="cal-systems" role="group" aria-label={t(lang, 'calendarSystem')}>
            {CALENDAR_SYSTEMS.map((s) => (
              <button
                key={s}
                type="button"
                data-testid={`${testId}-system-${s}`}
                className={`cal-chip${s === system ? ' active' : ''}`}
                aria-pressed={s === system}
                onClick={() => switchSystem(s)}
              >
                {t(lang, s)}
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
              const greg = fromJdn('gregorian', cell.jdn)
              return (
                <button
                  key={cell.jdn}
                  type="button"
                  data-testid={`${testId}-day-${formatCalDateIso(greg)}`}
                  data-jdn={cell.jdn}
                  disabled={isDisabledDay(cell.jdn)}
                  className={[
                    'cal-day',
                    cell.inMonth ? '' : ' out',
                    isToday ? ' today' : '',
                    isSelected ? ' selected' : '',
                  ].join('')}
                  aria-label={formatCalDate(system, cell.date, lang)}
                  onClick={() => selectJdn(cell.jdn)}
                >
                  {toLocaleDigits(cell.date.d, lang)}
                </button>
              )
            })}
          </div>
          {selected && (
            <p className="dp-selected" data-testid={`${testId}-selected`}>
              {formatCalDate(system, selected, lang)}
            </p>
          )}
        </div>,
        document.body,
      )}
    </div>
  )
}
