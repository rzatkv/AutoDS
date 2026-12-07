import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import App from '../App'
import { formatTime, isValidIsoDate, normalizeIsoDateInput } from '../i18n'
import { resetCannedRound, resetCannedTwoFa } from '../cannedData'

// Language-purity round 2 (user, 2026-12-02) — the 6 spots the live
// check still found English in the Persian UI after round 1:
// (1) theme preset names (34 of 40), (2) "PM" in the header
// timestamp, (3) "mm/dd/yyyy" date placeholders, (4) "ZIP" in
// Downloads, (5) Roles code column, (6) "iLO" in Devices.
// (5) and (6) are machine identifiers / proper nouns — documented
// keeps, asserted here only via the code comment, not the UI.
vi.mock('../live/useLiveData', () => import('./live-stub'))
vi.mock('qrcode', () => ({ default: { toDataURL: async () => 'data:image/png;base64,FAKEQR' } }))

beforeEach(() => {
  resetCannedRound()
  resetCannedTwoFa()
  window.localStorage.clear()
  window.localStorage.setItem('autods.token', 'test-token')
  window.localStorage.setItem('autods.user', JSON.stringify({ username: 'demo', role: 'super_admin', email: 'canned@autods.local' }))
})

function renderLang(lang: 'fa' | 'en', route: string) {
  window.localStorage.setItem('autods.lang', lang)
  window.location.hash = `#/${route}`
  return render(<App />)
}

/** All 40 preset ids with their translated names (fa / en). */
const PRESET_NAMES: Array<[string, string, string]> = [
  ['default', 'پیش‌فرض', 'Default'],
  ['ocean', 'اقیانوسی', 'Ocean'],
  ['forest', 'جنگلی', 'Forest'],
  ['sunset', 'غروب', 'Sunset'],
  ['graphite', 'گرافیتی', 'Graphite'],
  ['rose', 'رزی', 'Rose'],
  ['teal', 'فیروزه‌ای', 'Teal'],
  ['amber', 'کهربایی', 'Amber'],
  ['lime', 'لیموعی', 'Lime'],
  ['ruby', 'یاقوتی', 'Ruby'],
  ['midnight', 'نیمه‌شب', 'Midnight'],
  ['coral', 'مرجانی', 'Coral'],
  ['mint', 'نعنایی', 'Mint'],
  ['sky', 'آسمانی', 'Sky'],
  ['plum', 'آلویی', 'Plum'],
  ['gold', 'طلایی', 'Gold'],
  ['crimson', 'زرشکی', 'Crimson'],
  ['azure', 'لاجوردی', 'Azure'],
  ['lavender', 'اسطوخودوسی', 'Lavender'],
  ['slate', 'سنگی', 'Slate'],
  ['citrine', 'سیترین', 'Citrine'],
  ['cyan', 'سیان', 'Cyan'],
  ['pink', 'صورتی', 'Pink'],
  ['fuchsia', 'سرخابی', 'Fuchsia'],
  ['iris', 'زنبقی', 'Iris'],
  ['tangerine', 'نارنگی', 'Tangerine'],
  ['olive', 'زیتونی', 'Olive'],
  ['berry', 'توتی', 'Berry'],
  ['navy', 'سرمه‌ای', 'Navy'],
  ['wine', 'شرابی', 'Wine'],
  ['jade', 'یشمی', 'Jade'],
  ['aqua', 'آکوا', 'Aqua'],
  ['magenta', 'مژنتا', 'Magenta'],
  ['brick', 'آجری', 'Brick'],
  ['bronze', 'برنزی', 'Bronze'],
  ['steel', 'فولادی', 'Steel'],
  ['blush', 'صورتی روشن', 'Blush'],
  ['moss', 'خزه‌ای', 'Moss'],
  ['apricot', 'زردآلویی', 'Apricot'],
  ['cobalt', 'کبالتی', 'Cobalt'],
]

describe('lang-round2: all 40 theme preset names', () => {
  it.each(['fa', 'en'] as const)(
    'every preset name is translated in %s (no raw English id in fa)',
    async (lang) => {
      renderLang(lang, 'settings')
      await waitFor(() => expect(screen.getByTestId('theme-picker')).toBeInTheDocument())
      expect(PRESET_NAMES).toHaveLength(40)
      for (const [id, fa, en] of PRESET_NAMES) {
        const button = screen.getByTestId(`theme-preset-${id}`)
        expect(button).toHaveTextContent(lang === 'fa' ? fa : en)
        if (lang === 'fa') expect(button.textContent).not.toMatch(/[A-Za-z]/)
      }
    },
  )
})

describe('lang-round2: audit date inputs', () => {
  it('fa: from/to are date pickers with a Persian placeholder; Persian-digit Jalali typing is accepted', async () => {
    renderLang('fa', 'audit')
    const from = await waitFor(() => screen.getByTestId('activity-filter-from'))
    const to = screen.getByTestId('activity-filter-to')
    expect(from).toHaveAttribute('type', 'text')
    expect(to).toHaveAttribute('type', 'text')
    expect(from).toHaveAttribute('placeholder', '۲۰۲۶-۱۲-۰۲')
    expect(to).toHaveAttribute('placeholder', '۲۰۲۶-۱۲-۰۲')
    expect(screen.getByTestId('activity-filter-from-toggle')).toBeInTheDocument()
    // Typing a Jalali date in Persian digits shows it in Jalali (the
    // picker's system); the stored value stays Gregorian ISO.
    fireEvent.change(from, { target: { value: '۱۴۰۵-۰۹-۱۲' } })
    expect(from).toHaveValue('۱۴۰۵-۰۹-۱۲')
    // Switching the picker to Gregorian lets the same field take a
    // Gregorian date; in the fa UI it is displayed with Persian
    // digits, while the stored value stays Latin Gregorian ISO.
    fireEvent.focus(from)
    fireEvent.click(screen.getByTestId('activity-filter-from-system-gregorian'))
    fireEvent.change(from, { target: { value: '2026-12-02' } })
    expect(from).toHaveValue('۲۰۲۶-۱۲-۰۲')
    // An impossible date is rejected inline on blur and applies
    // nothing (the field reverts to empty).
    fireEvent.change(to, { target: { value: '۱۴۰۵-۱۳-۴۵' } })
    fireEvent.blur(to)
    expect(screen.getByTestId('activity-filter-to-error')).toBeInTheDocument()
    expect(to).toHaveValue('')
  })

  it('en: from/to placeholders show the ISO example', async () => {
    renderLang('en', 'audit')
    const from = await waitFor(() => screen.getByTestId('activity-filter-from'))
    expect(from).toHaveAttribute('type', 'text')
    expect(from).toHaveAttribute('placeholder', '2026-12-02')
    expect(screen.getByTestId('activity-filter-from-toggle')).toBeInTheDocument()
  })
})

describe('lang-round2: other date inputs use the same translated control', () => {
  it('reports export modal from/to are date pickers with a translated placeholder', async () => {
    renderLang('fa', 'reports')
    fireEvent.click(await waitFor(() => screen.getByTestId('report-export-open')))
    const from = await waitFor(() => screen.getByTestId('report-from'))
    expect(from).toHaveAttribute('type', 'text')
    expect(from).toHaveAttribute('placeholder', '۲۰۲۶-۱۲-۰۲')
    expect(screen.getByTestId('report-to')).toHaveAttribute('placeholder', '۲۰۲۶-۱۲-۰۲')
    expect(screen.getByTestId('report-from-toggle')).toBeInTheDocument()
    // Picking a day in the popup fills the field in the picker system.
    fireEvent.focus(from)
    fireEvent.click(screen.getByTestId('report-from-day-2026-12-03'))
    expect(from).toHaveValue('۱۴۰۵-۰۹-۱۲')
  })

  it('sent-notifications from/to are date pickers with a translated placeholder', async () => {
    renderLang('fa', 'sent-notifications')
    const from = await waitFor(() => screen.getByTestId('sent-filter-from'))
    expect(from).toHaveAttribute('type', 'text')
    expect(from).toHaveAttribute('placeholder', '۲۰۲۶-۱۲-۰۲')
    expect(screen.getByTestId('sent-filter-to')).toHaveAttribute('placeholder', '۲۰۲۶-۱۲-۰۲')
    expect(screen.getByTestId('sent-filter-from-toggle')).toBeInTheDocument()
  })

  it('api-key expiry is a date picker; an invalid date is rejected inline and never submitted', async () => {
    renderLang('fa', 'settings')
    fireEvent.click(await waitFor(() => screen.getByTestId('settings-tab-api-keys')))
    fireEvent.click(await waitFor(() => screen.getByTestId('api-key-create-open')))
    const expiry = await waitFor(() => screen.getByTestId('api-key-expiry'))
    expect(expiry).toHaveAttribute('type', 'text')
    expect(expiry).toHaveAttribute('placeholder', '۲۰۲۶-۱۲-۰۲')
    expect(screen.getByTestId('api-key-expiry-toggle')).toBeInTheDocument()
    // An impossible month is rejected inline on blur; the field
    // reverts to empty, so the key is created with no expiry instead
    // of failing validation.
    fireEvent.change(expiry, { target: { value: '۱۴۰۵-۱۳-۴۵' } })
    fireEvent.blur(expiry)
    expect(screen.getByTestId('api-key-expiry-error')).toBeInTheDocument()
    expect(expiry).toHaveValue('')
    fireEvent.change(screen.getByTestId('api-key-name'), { target: { value: 'No-expiry key' } })
    fireEvent.submit(screen.getByTestId('api-key-create-form'))
    await waitFor(() => expect(screen.getByTestId('api-key-secret')).toBeInTheDocument())
    expect(screen.queryByTestId('api-key-form-error')).not.toBeInTheDocument()
  })

  it('api-key expiry accepts a valid Jalali date typed in Persian digits', async () => {
    renderLang('fa', 'settings')
    fireEvent.click(await waitFor(() => screen.getByTestId('settings-tab-api-keys')))
    fireEvent.click(await waitFor(() => screen.getByTestId('api-key-create-open')))
    const expiry = await waitFor(() => screen.getByTestId('api-key-expiry'))
    fireEvent.change(expiry, { target: { value: '۱۴۰۵-۰۹-۱۲' } })
    expect(expiry).toHaveValue('۱۴۰۵-۰۹-۱۲')
    expect(screen.queryByTestId('api-key-expiry-error')).not.toBeInTheDocument()
  })
})

describe('lang-round2: ZIP label in Downloads', () => {
  it('fa: the WHMCS module hint says زیپ, never ZIP', async () => {
    renderLang('fa', 'downloads')
    const card = await waitFor(() => screen.getByTestId('downloads-card'))
    expect(card).toHaveTextContent('زیپ')
    expect(card.textContent).not.toContain('ZIP')
  })

  it('en: the WHMCS module hint still says ZIP', async () => {
    renderLang('en', 'downloads')
    const card = await waitFor(() => screen.getByTestId('downloads-card'))
    expect(card).toHaveTextContent('ZIP')
  })
})

describe('lang-round2: date/time helpers', () => {
  it('normalizeIsoDateInput converts Persian/Arabic digits and strips the rest', () => {
    expect(normalizeIsoDateInput('۲۰۲۶-۱۲-۰۲')).toBe('2026-12-02')
    expect(normalizeIsoDateInput('٢٠٢٦-١٢-٠٢')).toBe('2026-12-02')
    expect(normalizeIsoDateInput('2026/12/02')).toBe('20261202')
    expect(normalizeIsoDateInput('2026-12-02extra')).toBe('2026-12-02')
  })

  it('isValidIsoDate accepts real ISO dates only', () => {
    expect(isValidIsoDate('2026-12-02')).toBe(true)
    expect(isValidIsoDate('2026-02-29')).toBe(false)
    expect(isValidIsoDate('2024-02-29')).toBe(true)
    expect(isValidIsoDate('2026-13-01')).toBe(false)
    expect(isValidIsoDate('2026-12-2')).toBe(false)
    expect(isValidIsoDate('')).toBe(false)
    expect(isValidIsoDate('20261202')).toBe(false)
  })

  it('formatTime is 24h with Persian digits in fa and 12h with AM/PM in en', () => {
    const afternoon = new Date('2026-11-29T16:34:56Z')
    expect(formatTime(afternoon, 'fa')).not.toMatch(/AM|PM/i)
    expect(formatTime(afternoon, 'fa')).toMatch(/[۰-۹]/)
    expect(formatTime(afternoon, 'en')).toMatch(/[AP]M/)
  })
})
