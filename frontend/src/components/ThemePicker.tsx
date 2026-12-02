import { useEffect, useState } from 'react'
import { Check } from 'lucide-react'
import { useApp } from '../context'
import { t, type TranslationKey } from '../i18n'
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

/** Preset ids are theme names, not UI copy: rendered through i18n so
 * the picker shows no raw English in the Persian UI. Unknown future
 * presets fall back to the raw id. */
const PRESET_LABEL: Record<string, TranslationKey> = {
  default: 'themePresetDefault',
  ocean: 'themePresetOcean',
  forest: 'themePresetForest',
  sunset: 'themePresetSunset',
  graphite: 'themePresetGraphite',
  rose: 'themePresetRose',
  teal: 'themePresetTeal',
  amber: 'themePresetAmber',
  lime: 'themePresetLime',
  ruby: 'themePresetRuby',
  midnight: 'themePresetMidnight',
  coral: 'themePresetCoral',
  mint: 'themePresetMint',
  sky: 'themePresetSky',
  plum: 'themePresetPlum',
  gold: 'themePresetGold',
  crimson: 'themePresetCrimson',
  azure: 'themePresetAzure',
  lavender: 'themePresetLavender',
  slate: 'themePresetSlate',
  citrine: 'themePresetCitrine',
  cyan: 'themePresetCyan',
  pink: 'themePresetPink',
  fuchsia: 'themePresetFuchsia',
  iris: 'themePresetIris',
  tangerine: 'themePresetTangerine',
  olive: 'themePresetOlive',
  berry: 'themePresetBerry',
  navy: 'themePresetNavy',
  wine: 'themePresetWine',
  jade: 'themePresetJade',
  aqua: 'themePresetAqua',
  magenta: 'themePresetMagenta',
  brick: 'themePresetBrick',
  bronze: 'themePresetBronze',
  steel: 'themePresetSteel',
  blush: 'themePresetBlush',
  moss: 'themePresetMoss',
  apricot: 'themePresetApricot',
  cobalt: 'themePresetCobalt',
}

/**
 * Theme picker — segmented light/dark/auto control + preset swatch grid
 * + custom colour builder. Rendered INLINE in the Settings page:
 * there is no topbar button and no dialog — the dialog is gone
 * entirely (it was taller than a phone viewport, its close button
 * scrolled out of view and its bottom was cut by the bottom
 * navigation). State lives in localStorage (see theme.ts); it stays in
 * sync with the header light/dark toggle via the
 * `autods-theme-change` window event.
 */
export function ThemePicker() {
  const { lang } = useApp()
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

  // Auto mode resolves the OS theme ONCE, when the theme is applied
  // (boot, or an explicit picker/toggle change via applyThemeFull).
  // There used to be a live matchMedia('(prefers-color-scheme: dark)')
  // 'change' listener here that re-applied the theme whenever the OS
  // flipped — on a phone that fires on the OS dark-mode schedule /
  // battery saver, so the theme changed "at random" with no admin
  // action (user report 2026-12-01). The listener is gone on purpose:
  // the theme only changes when the admin changes it; the saved mode
  // is what loads. A reload re-resolves auto from the OS at that time.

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
    <div data-testid="theme-picker" className="theme-picker-inline glass-card">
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
            <span className="theme-preset-name">{PRESET_LABEL[p.id] ? t(lang, PRESET_LABEL[p.id]) : p.id}</span>
            {preset === p.id && <span className="theme-preset-check"><Check size={16} aria-hidden="true" /></span>}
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
          {preset === 'custom' && <span className="theme-preset-check"><Check size={16} aria-hidden="true" /></span>}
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
  )
}
