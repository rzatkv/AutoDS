import { afterEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fireEvent, render, screen } from '@testing-library/react'
import App from '../App'
import {
  DEFAULT_CUSTOM,
  THEME_PRESETS,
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
  it('defaults to auto mode resolving to light', () => {
    expect(initialMode()).toBe('auto')
    expect(initialTheme()).toBe('light')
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

describe('theme picker', () => {
  it('applies the default preset on first load', () => {
    renderAuthed('dashboard')
    expect(document.documentElement.dataset.preset).toBe('default')
    expect(accent()).toBe('#6D5DF6')
  })

  it('opens from the header and lists all 40 presets plus custom', () => {
    renderAuthed('dashboard')
    fireEvent.click(screen.getByTestId('theme-picker-toggle'))
    expect(screen.getByTestId('theme-picker')).toBeInTheDocument()
    expect(screen.getByTestId('theme-preset-ocean')).toBeInTheDocument()
    expect(screen.getByTestId('theme-preset-cobalt')).toBeInTheDocument()
    expect(screen.getByTestId('theme-preset-custom')).toBeInTheDocument()
  })

  it('switching preset applies its colours and persists them', () => {
    renderAuthed('dashboard')
    fireEvent.click(screen.getByTestId('theme-picker-toggle'))
    fireEvent.click(screen.getByTestId('theme-preset-ocean'))
    expect(accent()).toBe('#0284C7')
    expect(window.localStorage.getItem('autods.theme.preset')).toBe('ocean')
    expect(document.documentElement.dataset.preset).toBe('ocean')
  })

  it('switching mode to dark applies the dark variant', () => {
    renderAuthed('dashboard')
    fireEvent.click(screen.getByTestId('theme-picker-toggle'))
    fireEvent.click(screen.getByTestId('theme-preset-ocean'))
    fireEvent.click(screen.getByTestId('theme-mode-dark'))
    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(accent()).toBe('#38BDF8')
    expect(window.localStorage.getItem('autods.theme.mode')).toBe('dark')
  })

  it('custom preset shows colour fields and persists a custom colour', () => {
    renderAuthed('dashboard')
    fireEvent.click(screen.getByTestId('theme-picker-toggle'))
    fireEvent.click(screen.getByTestId('theme-preset-custom'))
    const input = screen.getByTestId('theme-custom-accent') as HTMLInputElement
    fireEvent.change(input, { target: { value: '#ff0000' } })
    expect(document.documentElement.dataset.preset).toBe('custom')
    expect(accent()).toBe('#ff0000')
    expect(window.localStorage.getItem('autods.theme.custom')).toContain('#ff0000')
  })

  it('stays in sync when the header light/dark toggle is used', () => {
    renderAuthed('dashboard')
    fireEvent.click(screen.getByTestId('theme-picker-toggle'))
    fireEvent.click(screen.getByTestId('theme-mode-auto'))
    // LMP cycle: auto -> light -> dark (two clicks from auto).
    fireEvent.click(screen.getByTestId('theme-toggle'))
    expect(document.documentElement.dataset.theme).toBe('light')
    fireEvent.click(screen.getByTestId('theme-toggle'))
    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(screen.getByTestId('theme-mode-dark')).toHaveAttribute('aria-pressed', 'true')
  })

  it('renders fa labels by default and en after switching language', () => {
    renderAuthed('dashboard')
    expect(screen.getByTestId('theme-picker-toggle')).toHaveTextContent('انتخاب تم')
    fireEvent.click(screen.getByTestId('language-toggle'))
    fireEvent.click(screen.getByTestId('language-option-en'))
    expect(screen.getByTestId('theme-picker-toggle')).toHaveTextContent('Choose theme')
  })

  it('has an explicit close button inside the panel that closes the dialog', () => {
    renderAuthed('dashboard')
    fireEvent.click(screen.getByTestId('theme-picker-toggle'))
    const closeBtn = screen.getByTestId('theme-picker-close')
    expect(closeBtn).toBeInTheDocument()
    // The button lives inside the dialog panel (not in the header).
    expect(screen.getByTestId('theme-picker')).toContainElement(closeBtn)
    expect(closeBtn).toHaveAttribute('aria-label', 'بستن')
    fireEvent.click(closeBtn)
    expect(screen.queryByTestId('theme-picker')).not.toBeInTheDocument()
  })

  it('still closes via backdrop click and via Escape', () => {
    renderAuthed('dashboard')
    fireEvent.click(screen.getByTestId('theme-picker-toggle'))
    fireEvent.click(screen.getByTestId('theme-picker-backdrop'))
    expect(screen.queryByTestId('theme-picker')).not.toBeInTheDocument()
    fireEvent.click(screen.getByTestId('theme-picker-toggle'))
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByTestId('theme-picker')).not.toBeInTheDocument()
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

  it('theme picker panel is fixed to the viewport with safe insets', () => {
    const block = ruleBlock('.theme-picker-panel')
    expect(block).toMatch(/position:\s*fixed/)
    expect(block).toMatch(/left:\s*12px/)
    expect(block).toMatch(/right:\s*12px/)
    expect(block).toMatch(/max-width:\s*560px/)
    expect(block).toMatch(/max-height:\s*calc\(100dvh/)
    expect(block).not.toMatch(/position:\s*absolute/)
  })
})
