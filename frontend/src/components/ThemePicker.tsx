import { useEffect, useState } from 'react'
import { useApp } from '../context'
import { t } from '../i18n'
import {
  DEFAULT_CUSTOM,
  THEME_CHANGE_EVENT,
  THEME_PRESETS,
  applyThemeFull,
  initialCustom,
  initialMode,
  initialPreset,
  type CustomTheme,
  type ThemeMode,
} from '../theme'

const CUSTOM_FIELDS: Array<{ key: keyof CustomTheme; labelKey: 'customAccent' | 'customAccent2' | 'customBg' | 'customSurface' }> = [
  { key: 'accent', labelKey: 'customAccent' },
  { key: 'accent2', labelKey: 'customAccent2' },
  { key: 'bg', labelKey: 'customBg' },
  { key: 'surface', labelKey: 'customSurface' },
]

function presetLabel(id: string): string {
  return id.charAt(0).toUpperCase() + id.slice(1)
}

/**
 * Theme picker — ported from LicenseManagerPro's theme tab
 * (Settings.js: segmented light/dark/auto control + preset swatch grid
 * + custom colour builder). Mounted in the Layout header, so it is
 * reachable from every authenticated page. State lives in localStorage
 * (see theme.ts); it stays in sync with the header light/dark toggle
 * via the `autods-theme-change` window event.
 */
export function ThemePicker({ toggleTestId = 'theme-picker-toggle' }: { toggleTestId?: string }) {
  const { lang } = useApp()
  const [open, setOpen] = useState(false)
  const [mode, setMode] = useState<ThemeMode>(initialMode)
  const [preset, setPreset] = useState<string>(initialPreset)
  const [custom, setCustom] = useState<CustomTheme>(initialCustom)

  // Stay in sync when the theme changes elsewhere (header toggle).
  // This only updates local state — it never re-applies, so no loop.
  useEffect(() => {
    const sync = () => {
      setMode((prev) => {
        const next = initialMode()
        return next === prev ? prev : next
      })
      setPreset((prev) => {
        const next = initialPreset()
        return next === prev ? prev : next
      })
      setCustom((prev) => {
        const next = initialCustom()
        return JSON.stringify(next) === JSON.stringify(prev) ? prev : next
      })
    }
    window.addEventListener(THEME_CHANGE_EVENT, sync)
    return () => window.removeEventListener(THEME_CHANGE_EVENT, sync)
  }, [])

  // In auto mode, follow the OS theme like LMP's ThemeProvider does.
  useEffect(() => {
    if (mode !== 'auto' || typeof window.matchMedia !== 'function') return
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const onChange = () => applyThemeFull('auto', preset, custom)
    if (mq.addEventListener) mq.addEventListener('change', onChange)
    else if (typeof mq.addListener === 'function') mq.addListener(onChange)
    return () => {
      if (mq.removeEventListener) mq.removeEventListener('change', onChange)
      else if (typeof mq.removeListener === 'function') mq.removeListener(onChange)
    }
  }, [mode, preset, custom])

  // Close on Escape.
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open ])

  const changeMode = (next: ThemeMode) => {
    setMode(next)
    applyThemeFull(next, preset, custom)
  }

  const changePreset = (next: string) => {
    setPreset(next)
    applyThemeFull(mode, next, custom)
  }

  const changeCustom = (key: keyof CustomTheme, value: string) => {
    const next = { ...custom, [key]: value }
    setCustom(next)
    applyThemeFull(mode, 'custom', next)
    setPreset('custom')
  }

  return (
    <div className="relative">
      <button
        type="button"
        data-testid={toggleTestId}
        aria-label={t(lang, 'themePicker')}
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="rounded-lg border border-slate-300 px-3 py-1 text-sm dark:border-slate-600"
      >
        {t(lang, 'themePicker')}
      </button>
      {open && (
        <>
          <button
            type="button"
            aria-label={t(lang, 'themePicker')}
            data-testid="theme-picker-backdrop"
            onClick={() => setOpen(false)}
            className="theme-picker-backdrop"
          />
          <div
            data-testid="theme-picker"
            role="dialog"
            aria-label={t(lang, 'themePicker')}
            className="theme-picker-panel glass-card"
          >
            <div className="theme-mode-row">
              <span className="theme-mode-label">{t(lang, 'themeMode')}</span>
              <div className="segmented">
                {(['light', 'dark', 'auto'] as ThemeMode[]).map((m) => (
                  <button
                    key={m}
                    type="button"
                    data-testid={`theme-mode-${m}`}
                    className={mode === m ? 'segmented-btn active' : 'segmented-btn'}
                    aria-pressed={mode === m}
                    onClick={() => changeMode(m)}
                  >
                    {t(lang, m)}
                  </button>
                ))}
              </div>
              {/* Explicit close button: the fixed backdrop covers the
                  header toggle while the dialog is open, so without this
                  the only close paths were backdrop-click and Escape. */}
              <button
                type="button"
                data-testid="theme-picker-close"
                aria-label={t(lang, 'close')}
                onClick={() => setOpen(false)}
                className="theme-picker-close"
              >
                <span aria-hidden="true">×</span>
              </button>
            </div>
            <h3 className="theme-picker-heading">{t(lang, 'themePresets')}</h3>
            <div className="theme-preset-grid">
              {THEME_PRESETS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  data-testid={`theme-preset-${p.id}`}
                  className={preset === p.id ? 'theme-preset active' : 'theme-preset'}
                  aria-pressed={preset === p.id}
                  onClick={() => changePreset(p.id)}
                >
                  <span
                    className="theme-preset-swatch"
                    style={{ background: p.light.gradient }}
                  />
                  <span className="theme-preset-name">{presetLabel(p.id)}</span>
                  {preset === p.id && <span className="theme-preset-check">✓</span>}
                </button>
              ))}
              <button
                type="button"
                data-testid="theme-preset-custom"
                className={preset === 'custom' ? 'theme-preset active' : 'theme-preset'}
                aria-pressed={preset === 'custom'}
                onClick={() => changePreset('custom')}
              >
                <span
                  className="theme-preset-swatch"
                  style={{
                    background: `linear-gradient(135deg, ${custom.accent}, ${custom.accent2})`,
                  }}
                />
                <span className="theme-preset-name">{t(lang, 'customTheme')}</span>
                {preset === 'custom' && <span className="theme-preset-check">✓</span>}
              </button>
            </div>
            {preset === 'custom' && (
              <div className="theme-custom">
                <h4>{t(lang, 'themeCustom')}</h4>
                <div className="theme-custom-fields">
                  {CUSTOM_FIELDS.map(({ key, labelKey }) => (
                    <label key={key} className="theme-custom-field">
                      {t(lang, labelKey)}
                      <input
                        type="color"
                        data-testid={`theme-custom-${key}`}
                        value={custom[key] || DEFAULT_CUSTOM[key]}
                        onChange={(e) => changeCustom(key, e.target.value)}
                      />
                      <span className="theme-custom-value">
                        {custom[key] || DEFAULT_CUSTOM[key]}
                      </span>
                    </label>
                  ))}
                </div>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  )
}
