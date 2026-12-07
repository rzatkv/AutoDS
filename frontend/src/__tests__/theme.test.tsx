import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fireEvent, render, screen } from '@testing-library/react'
import App from '../App'
import {
  DEFAULT_CUSTOM,
  THEME_PRESETS,
  applyResolvedTheme,
  applyTheme,
  applyThemeFull,
  initialCustom,
  initialMode,
  initialPreset,
  initialTheme,
} from '../theme'

// Live layer: the real useLiveData() exists (src/live/useLiveData.ts),
// but tests stub it (see ./live-stub.ts) — the real hook fetches
// asynchronously and polls every 5s, advancing the simulated feed,
// which would make assertions on exact values flaky. The stub serves
// the mock feed synchronously with the same contract:
// useLiveData(path) returns { data, source, lastUpdated, live, refresh }.
// LiveProvider/LiveBadge are real and are NOT mocked.
vi.mock('../live/useLiveData', () => import('./live-stub'))

const INLINE_VARS = [
  '--accent',
  '--accent-2',
  '--accent-soft',
  '--accent-gradient',
  '--hero-gradient',
  '--bg',
  '--surface',
]

afterEach(() => {
  const root = document.documentElement
  for (const name of INLINE_VARS) root.style.removeProperty(name)
  delete root.dataset.preset
})

function renderAuthed(route: string) {
  window.localStorage.setItem('autods.token', 'test-token')
  window.location.hash = '#/' + route
  return render(<App />)
}

function accent(): string {
  return document.documentElement.style.getPropertyValue('--accent')
}

describe('ported LMP presets', () => {
  it('has exactly 40 presets with unique ids', () => {
    expect(THEME_PRESETS).toHaveLength(40)
    const ids = THEME_PRESETS.map((p) => p.id)
    expect(new Set(ids).size).toBe(40)
  })

  it('defaults to the magenta/violet glass preset', () => {
    const preset = THEME_PRESETS[0]
    expect(preset.id).toBe('default')
    expect(preset.light.accent).toBe('#6D5DF6')
    expect(preset.light.accent2).toBe('#5A48E8')
    expect(preset.dark.accent).toBe('#7B6CFF')
    expect(DEFAULT_CUSTOM.accent).toBe('#6D5DF6')
    expect(DEFAULT_CUSTOM.bg).toBe('#F6F6FB')
    expect(DEFAULT_CUSTOM.surface).toBe('#FFFFFF')
  })

  it('every preset has light+dark variants with hex accents and gradients', () => {
    const hex = /^#[0-9a-fA-F]{6}$/
    for (const p of THEME_PRESETS) {
      for (const variant of [p.light, p.dark]) {
        expect(variant.accent).toMatch(hex)
        expect(variant.accent2).toMatch(hex)
        expect(variant.gradient).toContain('linear-gradient')
        expect(variant.hero).toContain('linear-gradient')
      }
    }
  })

  it('light accents are all distinct (LMP 40-preset correction)', () => {
    const accents = THEME_PRESETS.map((p) => p.light.accent)
    expect(new Set(accents).size).toBe(40)
  })

  it('presets are byte-identical to LMP theme.js (no drift)', () => {
    // The port was verified by script once; this pins it so any later
    // edit to either side fails loudly instead of drifting silently.
    const lmpPath = join(process.cwd(), '..', 'license-manager-pro', 'frontend', 'src', 'theme.js')
    let src: string
    try {
      src = readFileSync(lmpPath, 'utf8')
    } catch {
      // The LMP repo is not checked out next to AutoDS in this
      // environment — the structural preset tests above still pin the
      // port; the byte check runs wherever both repos are present.
      console.warn(`LMP repo not found at ${lmpPath} — skipping byte-identical preset check`)
      return
    }
    const start = src.indexOf('export const THEME_PRESETS = [')
    expect(start, 'THEME_PRESETS in LMP theme.js').toBeGreaterThanOrEqual(0)
    const bracket = src.indexOf('[', start)
    let depth = 0
    let end = -1
    for (let i = bracket; i < src.length; i++) {
      if (src[i] === '[') depth++
      else if (src[i] === ']') {
        depth--
        if (depth === 0) { end = i + 1; break }
      }
    }
    expect(end, 'matching close bracket').toBeGreaterThan(0)
    const lmpPresets = new Function(`return (${src.slice(bracket, end)})`)() as unknown
    expect(lmpPresets).toEqual(THEME_PRESETS)
  })
})

describe('theme modes', () => {
  it('defaults to dark mode (LMP parity)', () => {
    expect(initialMode()).toBe('dark')
    expect(initialTheme()).toBe('dark')
    expect(initialPreset()).toBe('default')
    expect(initialCustom()).toEqual(DEFAULT_CUSTOM)
  })

  it('restores the legacy stored resolved theme', () => {
    window.localStorage.setItem('autods.theme', 'dark')
    expect(initialMode()).toBe('dark')
    expect(initialTheme()).toBe('dark')
  })

  it('applyThemeFull applies preset vars and persists mode + preset', () => {
    applyThemeFull('dark', 'ocean', DEFAULT_CUSTOM)
    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(document.documentElement.dataset.preset).toBe('ocean')
    expect(accent()).toBe('#38BDF8')
    expect(window.localStorage.getItem('autods.theme.mode')).toBe('dark')
    expect(window.localStorage.getItem('autods.theme.preset')).toBe('ocean')
    expect(window.localStorage.getItem('autods.theme')).toBe('dark')
  })

  it('custom preset sets --bg/--surface; a named preset removes them', () => {
    applyThemeFull('light', 'custom', { accent: '#112233', accent2: '#445566', bg: '#AABBCC', surface: '#DDEEFF' })
    expect(accent()).toBe('#112233')
    expect(document.documentElement.style.getPropertyValue('--bg')).toBe('#AABBCC')
    expect(document.documentElement.style.getPropertyValue('--surface')).toBe('#DDEEFF')
    applyThemeFull('light', 'forest', DEFAULT_CUSTOM)
    expect(document.documentElement.style.getPropertyValue('--bg')).toBe('')
    expect(accent()).toBe('#16A34A')
  })

  it('legacy applyTheme keeps the old contract and re-applies the preset variant', () => {
    window.localStorage.setItem('autods.theme.preset', 'ocean')
    applyTheme('dark')
    expect(document.documentElement).toHaveClass('dark')
    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(window.localStorage.getItem('autods.theme')).toBe('dark')
    expect(accent()).toBe('#38BDF8')
    applyTheme('light')
    expect(document.documentElement).not.toHaveClass('dark')
    expect(accent()).toBe('#0284C7')
  })
})

describe('theme picker (Settings, inline — LMP pattern)', () => {
  it('is inline in Settings and lists all 40 presets plus custom', () => {
    renderAuthed('settings')
    expect(screen.getByTestId('theme-picker')).toBeInTheDocument()
    expect(screen.getByTestId('theme-preset-ocean')).toBeInTheDocument()
    expect(screen.getByTestId('theme-preset-cobalt')).toBeInTheDocument()
    expect(screen.getByTestId('theme-preset-custom')).toBeInTheDocument()
    // No dialog anywhere: no toggle button, backdrop or close button.
    expect(screen.queryByTestId('theme-picker-toggle')).not.toBeInTheDocument()
    expect(screen.queryByTestId('theme-picker-backdrop')).not.toBeInTheDocument()
    expect(screen.queryByTestId('theme-picker-close')).not.toBeInTheDocument()
  })

  it('is absent from the dashboard topbar', () => {
    renderAuthed('dashboard')
    expect(screen.queryByTestId('theme-picker')).not.toBeInTheDocument()
    expect(screen.queryByTestId('theme-picker-toggle')).not.toBeInTheDocument()
  })

  it('switching preset applies its colours and persists them', () => {
    renderAuthed('settings')
    fireEvent.click(screen.getByTestId('theme-preset-ocean'))
    // Default mode is dark, so the dark variant's accent applies.
    expect(accent()).toBe('#38BDF8')
    expect(window.localStorage.getItem('autods.theme.preset')).toBe('ocean')
    expect(document.documentElement.dataset.preset).toBe('ocean')
  })

  it('switching mode to dark applies the dark variant', () => {
    renderAuthed('settings')
    fireEvent.click(screen.getByTestId('theme-preset-ocean'))
    fireEvent.click(screen.getByTestId('theme-mode-dark'))
    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(accent()).toBe('#38BDF8')
    expect(window.localStorage.getItem('autods.theme.mode')).toBe('dark')
  })

  it('custom preset shows colour fields and persists a custom colour', () => {
    renderAuthed('settings')
    fireEvent.click(screen.getByTestId('theme-preset-custom'))
    const input = screen.getByTestId('theme-custom-accent') as HTMLInputElement
    fireEvent.change(input, { target: { value: '#ff0000' } })
    expect(document.documentElement.dataset.preset).toBe('custom')
    expect(accent()).toBe('#ff0000')
    expect(window.localStorage.getItem('autods.theme.custom')).toContain('#ff0000')
  })

  it('stays in sync when the header light/dark toggle is used', () => {
    renderAuthed('settings')
    fireEvent.click(screen.getByTestId('theme-mode-auto'))
    // Cycle: auto -> light -> dark (two clicks from auto).
    fireEvent.click(screen.getByTestId('theme-toggle'))
    expect(document.documentElement.dataset.theme).toBe('light')
    fireEvent.click(screen.getByTestId('theme-toggle'))
    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(screen.getByTestId('theme-mode-dark')).toHaveAttribute('aria-pressed', 'true')
  })

  it('renders fa labels by default and en after switching language', () => {
    renderAuthed('settings')
    expect(screen.getByText('انتخاب تم')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('language-toggle'))
    fireEvent.click(screen.getByTestId('language-option-en'))
    expect(screen.getByText('Choose theme')).toBeInTheDocument()
  })
})

/**
 * Structural CSS checks. Vitest runs with css:false, so jsdom never
 * applies styles.css — layout bugs (grid blowout, off-screen panel)
 * cannot be caught by computed style. Instead these tests pin the
 * rules the fixes depend on directly in the stylesheet source.
 */
describe('layout CSS guards (structural)', () => {
  // Vitest runs with css:false, so jsdom never applies styles.css —
  // layout bugs (grid blowout, off-screen panel) cannot be caught by
  // computed style. These tests pin the rules the fixes depend on by
  // reading the stylesheet source from disk (resolved from the package
  // root, which is vitest's working directory).
  const css: string = readFileSync(join(process.cwd(), 'src/styles.css'), 'utf8')

  function ruleBlock(selector: string): string {
    const start = css.indexOf(selector)
    expect(start, `${selector} rule exists in styles.css`).toBeGreaterThanOrEqual(0)
    const end = css.indexOf('}', start)
    return css.slice(start, end)
  }

  it('grid children can shrink below their min-content (services table clip)', () => {
    // .page-grid tracks are minmax(0,1fr), but a grid item's default
    // min-width:auto is its content's min-content width — a wide table
    // forces the .col-span-full item past the viewport and
    // .layout-content's overflow-x:hidden clips the RTL left columns.
    expect(ruleBlock('.page-grid > *')).toMatch(/min-width:\s*0/)
  })

  it('table wrapper is constrained so its own overflow:auto engages', () => {
    const block = ruleBlock('.table-wrap')
    expect(block).toMatch(/overflow:\s*auto/)
    expect(block).toMatch(/max-width:\s*100%/)
    expect(block).toMatch(/min-width:\s*0/)
  })

  it('theme picker is an inline Settings section, not a fixed dialog', () => {
    // The dialog is gone entirely: no fixed panel, backdrop or close.
    expect(css).not.toContain('.theme-picker-panel {')
    expect(css).not.toContain('.theme-picker-backdrop {')
    expect(css).not.toContain('.theme-picker-close {')
    const block = ruleBlock('.theme-picker-inline')
    expect(block).toMatch(/display:\s*flex/)
    expect(block).not.toMatch(/position:\s*fixed/)
    expect(block).not.toMatch(/position:\s*absolute/)
  })

  it('chart svg lays text out left-to-right so axis anchors hold', () => {
    expect(ruleBlock('.chart-svg')).toMatch(/direction:\s*ltr/)
  })

  it('services table fits a phone viewport without a half-cut column', () => {
    // Wide tables keep a readable minimum width and scroll inside
    // .table-wrap on phones (tables-fix round): the old fixed-layout
    // % shares squeezed the actions column to ~50px and clipped the
    // buttons, and split headers mid-word. Headers and cells wrap.
    expect(css).toContain('table[data-testid="services-table"]')
    expect(css).toContain('.table-wrap td.nowrap { white-space: normal; }')
    expect(css).not.toContain('table[data-testid="services-table"] { table-layout: fixed; }')
  })
})

describe('server-side theme sync (§17)', () => {
  const fetchMock = vi.fn()
  const prefsResponse = {
    theme_mode: 'light',
    theme_preset: 'sunset',
    theme_custom: { accent: '#EA580C', accent2: '#DC2626', bg: '#FFF7ED', surface: '#FFFFFF' },
  }

  beforeEach(() => {
    fetchMock.mockReset()
    window.localStorage.clear()
    document.documentElement.removeAttribute('data-preset')
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
    window.localStorage.clear()
  })

  function realMode() {
    vi.stubEnv('VITE_CANNED_DATA', 'false')
    vi.stubGlobal('fetch', fetchMock)
    window.localStorage.setItem('autods.token', 'test-token')
  }

  it('syncThemeFromServer applies the server theme and returns true', async () => {
    realMode()
    fetchMock.mockResolvedValue({ ok: true, json: async () => prefsResponse })
    const { syncThemeFromServer } = await import('../theme')
    const applied = await syncThemeFromServer()
    expect(applied).toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0][0]).toBe('/api/v1/users/me/preferences')
    expect(document.documentElement.dataset.theme).toBe('light')
    expect(document.documentElement.dataset.preset).toBe('sunset')
    expect(window.localStorage.getItem('autods.theme.mode')).toBe('light')
    expect(window.localStorage.getItem('autods.theme.preset')).toBe('sunset')
  })

  it('syncThemeFromServer returns false and keeps the local theme when the fetch fails', async () => {
    realMode()
    fetchMock.mockRejectedValue(new Error('offline'))
    const { applyThemeFull, syncThemeFromServer } = await import('../theme')
    applyThemeFull('dark', 'ocean', { accent: '#0284C7', accent2: '#0369A1', bg: '#F0F9FF', surface: '#FFFFFF' })
    // The apply above must NOT have pushed: the fetch mock rejects.
    const applied = await syncThemeFromServer()
    expect(applied).toBe(false)
    expect(document.documentElement.dataset.preset).toBe('ocean')
    expect(window.localStorage.getItem('autods.theme.preset')).toBe('ocean')
  })

  it('sync does nothing without a token or in mock/demo mode', async () => {
    const { syncThemeFromServer, syncThemeToServer, applyThemeFull } = await import('../theme')
    // No token at all.
    expect(await syncThemeFromServer()).toBe(false)
    syncThemeToServer()
    // Mock mode on + token present: still no server call.
    window.localStorage.setItem('autods.token', 'test-token')
    vi.stubGlobal('fetch', fetchMock)
    expect(await syncThemeFromServer()).toBe(false)
    syncThemeToServer()
    applyThemeFull('dark', 'forest', { accent: '#16A34A', accent2: '#15803D', bg: '#F0FDF4', surface: '#FFFFFF' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('applyThemeFull pushes the new theme to the server in real mode', async () => {
    realMode()
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({}) })
    const { applyThemeFull } = await import('../theme')
    applyThemeFull('dark', 'forest', { accent: '#16A34A', accent2: '#15803D', bg: '#F0FDF4', surface: '#FFFFFF' })
    // The PUT is fire-and-forget; flush the microtask queue.
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('/api/v1/users/me/preferences')
    expect(init.method).toBe('PUT')
    const body = JSON.parse(String(init.body))
    expect(body.theme_mode).toBe('dark')
    expect(body.theme_preset).toBe('forest')
    expect(body.theme_custom.accent).toBe('#16A34A')
  })
})

/**
 * Random theme change (user report, 2026-12-01): the theme changed to
 * something else at random even though the admin did not set it. Two
 * causes in AutoDS:
 * 1. The AppProvider mount effect called applyTheme() with the
 *    *resolved* theme, which overwrote a stored 'auto' mode with
 *    light/dark on every boot.
 * 2. The ThemePicker kept a live matchMedia('(prefers-color-scheme:
 *    dark)') 'change' listener in auto mode, so an OS dark-mode flip
 *    (phone schedule / battery saver) re-applied the theme mid-session
 *    with no admin action.
 * Both are fixed: the mount effect is DOM-only (applyResolvedTheme),
 * and auto resolves the OS theme only at apply/load time.
 */
describe('random theme change (user, 2026-12-01)', () => {
  const originalMatchMedia =
    typeof window.matchMedia === 'function' ? window.matchMedia.bind(window) : undefined
  let osDark = true
  let changeHandlers: Array<() => void> = []

  beforeEach(() => {
    osDark = true
    changeHandlers = []
    window.localStorage.removeItem('autods.theme.mode')
    window.localStorage.removeItem('autods.theme.preset')
    window.localStorage.removeItem('autods.theme.custom')
    window.localStorage.removeItem('autods.theme')
    window.matchMedia = vi.fn((query: string) => ({
      matches: query.includes('prefers-color-scheme: dark') ? osDark : false,
      media: query,
      addEventListener: (_type: string, fn: () => void) => {
        changeHandlers.push(fn)
      },
      removeEventListener: (_type: string, fn: () => void) => {
        changeHandlers = changeHandlers.filter((h) => h !== fn)
      },
      addListener: (fn: () => void) => {
        changeHandlers.push(fn)
      },
      removeListener: (fn: () => void) => {
        changeHandlers = changeHandlers.filter((h) => h !== fn)
      },
      dispatchEvent: () => false,
      onchange: null,
    })) as unknown as typeof window.matchMedia
  })

  afterEach(() => {
    if (originalMatchMedia) window.matchMedia = originalMatchMedia
    else delete (window as unknown as Record<string, unknown>).matchMedia
    window.localStorage.removeItem('autods.theme.mode')
    window.localStorage.removeItem('autods.theme.preset')
    window.localStorage.removeItem('autods.theme.custom')
    window.localStorage.removeItem('autods.theme')
  })

  it('applyResolvedTheme changes the DOM without touching the stored mode', () => {
    window.localStorage.setItem('autods.theme.mode', 'auto')
    window.localStorage.setItem('autods.theme.preset', 'ocean')
    applyResolvedTheme('light')
    expect(document.documentElement.dataset.theme).toBe('light')
    expect(window.localStorage.getItem('autods.theme.mode')).toBe('auto')
    expect(window.localStorage.getItem('autods.theme.preset')).toBe('ocean')
  })

  it('boot does not destroy a stored auto mode', () => {
    window.localStorage.setItem('autods.theme.mode', 'auto')
    window.localStorage.setItem('autods.theme.preset', 'ocean')
    renderAuthed('dashboard')
    // Resolved from the (mocked dark) OS at load, but the stored mode
    // stays 'auto' — the old mount effect rewrote it to 'dark'.
    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(document.documentElement.dataset.preset).toBe('ocean')
    expect(window.localStorage.getItem('autods.theme.mode')).toBe('auto')
  })

  it('an OS flip while the app is open does not change the theme in auto mode', () => {
    window.localStorage.setItem('autods.theme.mode', 'auto')
    window.localStorage.setItem('autods.theme.preset', 'ocean')
    renderAuthed('settings')
    expect(document.documentElement.dataset.theme).toBe('dark')
    // No live listener is registered on the OS query any more.
    expect(changeHandlers).toHaveLength(0)
    // Flip the OS to light and fire anything that was registered.
    osDark = false
    for (const fn of [...changeHandlers]) fn()
    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(window.localStorage.getItem('autods.theme.mode')).toBe('auto')
  })

  it('auto still re-resolves from the OS on the next load', () => {
    window.localStorage.setItem('autods.theme.mode', 'auto')
    window.localStorage.setItem('autods.theme.preset', 'ocean')
    const first = renderAuthed('dashboard')
    expect(document.documentElement.dataset.theme).toBe('dark')
    first.unmount()
    osDark = false
    renderAuthed('dashboard')
    expect(document.documentElement.dataset.theme).toBe('light')
    expect(window.localStorage.getItem('autods.theme.mode')).toBe('auto')
  })
})
