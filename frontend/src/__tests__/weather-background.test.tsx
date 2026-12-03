// WeatherBackground smoke test: scene + canvas render per season and
// weather kind; the storm derivation (thunder, or rain + wind >= 40)
// is the contract the CSS + App.tsx rely on.
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'

// jsdom has no canvas 2d context (logs "Not implemented" noise); the
// component guards a null context and renders the static scene only.
beforeAll(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
})
import WeatherBackground, {
  CANOPY_LAG_FRACTION,
  CANOPY_LAG_MAX_DEG,
  getCloudCount,
  getDiscAlpha,
  getStarBaseAlpha,
  getWeatherDisplayKind,
  isHeavyWeatherKind,
  isStormWeather,
  placeDiscClearOfRect,
  swayValue,
  SWAY_PARAMS,
  windBendAmplitudeDeg,
  windSwaySpeedFactor,
} from '../components/WeatherBackground'
import type { WeatherState } from '../weather'

const baseWeather: WeatherState = {
  kind: 'clear',
  windSpeedKmh: 0,
  windDirectionDeg: 0,
  temperatureC: null,
  location: { city: 'Tehran', country: 'Iran', latitude: 35.6892, longitude: 51.389 },
  source: 'live',
  fetchedAt: 0,
}

describe('isStormWeather / getWeatherDisplayKind', () => {
  it('thunder is a storm', () => {
    expect(isStormWeather({ ...baseWeather, kind: 'thunder' })).toBe(true)
    expect(getWeatherDisplayKind({ ...baseWeather, kind: 'thunder' })).toBe('storm')
  })
  it('rain + wind >= 40 is a storm; rain + wind 39 is not', () => {
    expect(isStormWeather({ ...baseWeather, kind: 'rain', windSpeedKmh: 40 })).toBe(true)
    expect(isStormWeather({ ...baseWeather, kind: 'rain', windSpeedKmh: 39 })).toBe(false)
    expect(getWeatherDisplayKind({ ...baseWeather, kind: 'rain', windSpeedKmh: 45 })).toBe('storm')
  })
  it('season-only never storms and never reports a live kind', () => {
    const w = { ...baseWeather, kind: 'rain' as const, windSpeedKmh: 60, source: 'season-only' as const }
    expect(isStormWeather(w)).toBe(false)
    expect(getWeatherDisplayKind(w)).toBe('season-only')
  })
  it('plain kinds pass through', () => {
    expect(getWeatherDisplayKind({ ...baseWeather, kind: 'snow' })).toBe('snow')
    expect(getWeatherDisplayKind({ ...baseWeather, kind: 'fog' })).toBe('fog')
  })
})

describe('round 11: disc/stars are never hidden by heavy weather', () => {
  it('rain/snow/thunder/fog are heavy; cloudy/clear are not', () => {
    for (const kind of ['rain', 'snow', 'thunder', 'fog'] as const) {
      expect(isHeavyWeatherKind(kind)).toBe(true)
    }
    expect(isHeavyWeatherKind('cloudy')).toBe(false)
    expect(isHeavyWeatherKind('clear')).toBe(false)
  })
  it('disc shows dimmed (0.85) under heavy weather, softened (0.95) through cloud, full (1) when clear', () => {
    expect(getDiscAlpha('rain')).toBe(0.85)
    expect(getDiscAlpha('snow')).toBe(0.85)
    expect(getDiscAlpha('thunder')).toBe(0.85)
    expect(getDiscAlpha('fog')).toBe(0.85)
    expect(getDiscAlpha('cloudy')).toBe(0.95)
    expect(getDiscAlpha('clear')).toBe(1)
  })
  it('stars show faint (0.8) under heavy weather, dimmed (0.85) through cloud, full (1) when clear', () => {
    expect(getStarBaseAlpha('rain')).toBe(0.8)
    expect(getStarBaseAlpha('snow')).toBe(0.8)
    expect(getStarBaseAlpha('cloudy')).toBe(0.85)
    expect(getStarBaseAlpha('clear')).toBe(1)
  })

  it('overcast kinds spawn clouds — live rain must show clouds, not a bare gradient', () => {
    expect(getCloudCount('cloudy', false)).toBe(7)
    expect(getCloudCount('rain', false)).toBe(5)
    expect(getCloudCount('snow', false)).toBe(5)
    expect(getCloudCount('fog', false)).toBe(5)
    expect(getCloudCount('clear', false)).toBe(0)
    expect(getCloudCount('thunder', true)).toBe(4)
    expect(getCloudCount('rain', true)).toBe(9)
  })
})

describe('round 11: JS-driven sway math (swayValue)', () => {
  it('oscillates 0 → +amplitude → 0 → -amplitude over 2 periods', () => {
    const p = { period: 7, delay: 0, amplitude: 28 }
    expect(swayValue(p, 0)).toBeCloseTo(0, 9)
    expect(swayValue(p, 3.5)).toBeCloseTo(28, 9)
    expect(swayValue(p, 7)).toBeCloseTo(0, 9)
    expect(swayValue(p, 10.5)).toBeCloseTo(-28, 9)
    expect(swayValue(p, 14)).toBeCloseTo(0, 9)
  })
  it('negative delay shifts the phase', () => {
    const p = { period: 8.5, delay: -3, amplitude: 28 }
    // t + delay = 0 → sin(0) = 0; t + delay = period/2 → sin(pi/2) = +1
    expect(swayValue(p, 3)).toBeCloseTo(0, 9)
    expect(swayValue(p, 3 + 8.5 / 2)).toBeCloseTo(28, 9)
  })
  it('every variant has sway/bend/canopy params with the CSS-matching periods; slide and canopy lean are 0 (round 16 follow-up: removed)', () => {
    expect(SWAY_PARAMS.a.sway.period).toBe(7)
    expect(SWAY_PARAMS.a.bend.period).toBe(9)
    expect(SWAY_PARAMS.a.canopy.period).toBe(5)
    expect(SWAY_PARAMS.b.sway.period).toBe(8.5)
    expect(SWAY_PARAMS.b.bend.period).toBe(10.5)
    expect(SWAY_PARAMS.b.canopy.period).toBe(6)
    expect(SWAY_PARAMS.c.sway.period).toBe(6)
    expect(SWAY_PARAMS.c.bend.period).toBe(8)
    expect(SWAY_PARAMS.c.canopy.period).toBe(4.2)
    for (const v of ['a', 'b', 'c'] as const) {
      expect(SWAY_PARAMS[v].sway.amplitude).toBe(0)
      expect(SWAY_PARAMS[v].bend.amplitude).toBe(1.5)
      expect(SWAY_PARAMS[v].canopy.amplitude).toBe(0)
    }
  })
})

describe('round 16 follow-up: wind-coupled bend (user correction 2026-12-03)', () => {
  it('calm air bends ±1.5°, 20 km/h ≈ ±4.25°, 40 km/h ±7°, stronger wind clamps at ±7°', () => {
    expect(windBendAmplitudeDeg(0)).toBeCloseTo(1.5, 9)
    expect(windBendAmplitudeDeg(20)).toBeCloseTo(4.25, 9)
    expect(windBendAmplitudeDeg(40)).toBeCloseTo(7, 9)
    expect(windBendAmplitudeDeg(80)).toBeCloseTo(7, 9)
    expect(windBendAmplitudeDeg(-5)).toBeCloseTo(1.5, 9)
  })
  it('gust quickening: 1.0x calm, 1.15x at 20 km/h, 1.3x at 40+ km/h', () => {
    expect(windSwaySpeedFactor(0)).toBeCloseTo(1, 9)
    expect(windSwaySpeedFactor(20)).toBeCloseTo(1.15, 9)
    expect(windSwaySpeedFactor(40)).toBeCloseTo(1.3, 9)
    expect(windSwaySpeedFactor(90)).toBeCloseTo(1.3, 9)
  })
  it('canopy lag never exceeds ±1.5° even in a 40+ km/h wind', () => {
    const lag = CANOPY_LAG_FRACTION * windBendAmplitudeDeg(80)
    expect(lag).toBeLessThanOrEqual(CANOPY_LAG_MAX_DEG)
  })
})

describe('round 15: login disc placement (placeDiscClearOfRect)', () => {
  // Measured live-DOM rects, desktop login 1919x998 (r15 diag):
  // hero x1096–1526 y385–613, form x700–1040 y90–908,
  // social x394–644 y398–600, controls x16–260 y16–54.
  const desktopLogin = [
    { left: 1096, top: 385, right: 1526, bottom: 613 },
    { left: 700, top: 90, right: 1040, bottom: 908 },
    { left: 394, top: 398, right: 644, bottom: 600 },
    { left: 16, top: 16, right: 260, bottom: 54 },
  ]
  it('desktop sunset (768,115) moves to the clear right zone, whole disc, same height', () => {
    expect(placeDiscClearOfRect(768, 115, 52, 1919, desktopLogin)).toEqual({ x: 1479.5, y: 115, r: 52 })
  })
  it('desktop sunrise (326,115) and day/moon (1305,115) already clear — untouched', () => {
    expect(placeDiscClearOfRect(326, 115, 52, 1919, desktopLogin)).toEqual({ x: 326, y: 115, r: 52 })
    expect(placeDiscClearOfRect(1305, 115, 52, 1919, desktopLogin)).toEqual({ x: 1305, y: 115, r: 52 })
    expect(placeDiscClearOfRect(1305, 115, 44, 1919, desktopLogin)).toEqual({ x: 1305, y: 115, r: 44 })
  })
  it('portrait login discs sit above the stacked layout — untouched', () => {
    const portraitLogin = [
      { left: 273, top: 460, right: 613, bottom: 760 },
      { left: 273, top: 776, right: 613, bottom: 1200 },
      { left: 273, top: 1216, right: 613, bottom: 1470 },
      { left: 16, top: 16, right: 260, bottom: 54 },
    ]
    expect(placeDiscClearOfRect(399, 221, 52, 886, portraitLogin)).toEqual({ x: 399, y: 221, r: 52 })
    expect(placeDiscClearOfRect(142, 221, 52, 886, portraitLogin)).toEqual({ x: 142, y: 221, r: 52 })
    expect(placeDiscClearOfRect(248, 221, 44, 886, portraitLogin)).toEqual({ x: 248, y: 221, r: 44 })
  })
  it('no rects (dashboard) — untouched', () => {
    expect(placeDiscClearOfRect(768, 115, 52, 1919, [])).toEqual({ x: 768, y: 115, r: 52 })
  })
  it('left zone when the right zone cannot fit', () => {
    const rects = [{ left: 800, top: 90, right: 1850, bottom: 908 }]
    expect(placeDiscClearOfRect(1300, 115, 52, 1919, rects)).toEqual({ x: 400, y: 115, r: 52 })
  })
  it('shrinks to r30 above the layout when no full-radius spot fits', () => {
    // One wide rect spanning almost the whole width: the right zone
    // cannot fit (right edge 1150 of 1200), the left zone cannot fit
    // (left edge 60), and above at full radius cannot fit either.
    const rects = [{ left: 60, top: 90, right: 1150, bottom: 908 }]
    expect(placeDiscClearOfRect(600, 115, 52, 1200, rects)).toEqual({ x: 600, y: 52, r: 30 })
  })
  it('the top-controls row does not poison the zones: sunset still goes right', () => {
    // Controls (top 16) overlap nothing in the disc band; the form
    // alone blocks the row, so the right zone is centred on the
    // strip right of the form — the same answer as without controls.
    const withoutControls = desktopLogin.filter((rc) => rc.top !== 16)
    expect(placeDiscClearOfRect(768, 115, 52, 1919, desktopLogin)).toEqual(
      placeDiscClearOfRect(768, 115, 52, 1919, withoutControls),
    )
  })
})

describe('round 15: maple crown + puddle rework', () => {
  it('broadleaf canopies carry a maple-leaf scatter (20 leaves each, pines none)', () => {
    const { container, unmount } = render(<WeatherBackground season="autumn" weather={baseWeather} />)
    // 6 broadleaf trees (a x4, c x2) x 20 leaves; the 4 pines get none.
    expect(container.querySelectorAll('.maple-leaf').length).toBe(120)
    expect(container.querySelectorAll('.tree-canopy-b .maple-leaf').length).toBe(0)
    unmount()
  })
  it('puddles carry tall trunk-reflection spikes and 4-point star sparkles', () => {
    const { container, unmount } = render(<WeatherBackground season="autumn" weather={baseWeather} />)
    expect(container.querySelectorAll('.puddle-star').length).toBe(6)
    unmount()
  })
})

describe('WeatherBackground', () => {
  it('renders the scene + canvas with season and display kind', () => {
    render(
      <WeatherBackground
        season="winter"
        weather={{ ...baseWeather, kind: 'snow', windSpeedKmh: 12 }}
      />,
    )
    const canvas = screen.getByTestId('weather-canvas')
    expect(canvas.getAttribute('data-season')).toBe('winter')
    expect(canvas.getAttribute('data-weather')).toBe('snow')
    const scene = screen.getByTestId('weather-scene')
    expect(scene.getAttribute('data-season')).toBe('winter')
    // Season published on <html> for the button-accent CSS.
    expect(document.documentElement.dataset.season).toBe('winter')
  })

  it('reports storm on the canvas for thunder', () => {
    render(<WeatherBackground season="autumn" weather={{ ...baseWeather, kind: 'thunder' }} />)
    expect(screen.getByTestId('weather-canvas').getAttribute('data-weather')).toBe('storm')
  })

  it('renders the scene for every season', () => {
    for (const season of ['spring', 'summer', 'autumn', 'winter'] as const) {
      const { unmount } = render(<WeatherBackground season={season} weather={baseWeather} />)
      expect(screen.getByTestId('weather-scene').getAttribute('data-season')).toBe(season)
      unmount()
    }
  })

  it('renders rain puddles in the scene (round 12 — maple reference; CSS shows them only while raining)', () => {
    const { container, unmount } = render(<WeatherBackground season="autumn" weather={baseWeather} />)
    const puddle = container.querySelector('.puddle')
    expect(puddle).not.toBeNull()
    expect(puddle!.querySelectorAll('ellipse').length).toBeGreaterThanOrEqual(6)
    unmount()
  })

  it('publishes the time of day on <html> and on the canvas', () => {
    const { unmount } = render(<WeatherBackground season="autumn" weather={baseWeather} />)
    const phase = document.documentElement.dataset.timeofday
    expect(['night', 'sunrise', 'day', 'sunset']).toContain(phase)
    expect(screen.getByTestId('weather-canvas').getAttribute('data-timeofday')).toBe(phase)
    unmount()
    delete document.documentElement.dataset.timeofday
  })

  it('?tod=night forces the night phase (debug override for verification)', () => {
    window.history.replaceState(null, '', '/?tod=night')
    try {
      const { unmount } = render(<WeatherBackground season="autumn" weather={baseWeather} />)
      expect(document.documentElement.dataset.timeofday).toBe('night')
      expect(screen.getByTestId('weather-canvas').getAttribute('data-timeofday')).toBe('night')
      unmount()
    } finally {
      window.history.replaceState(null, '', '/')
      delete document.documentElement.dataset.timeofday
    }
  })

  it('?tod=sunrise forces the sunrise phase', () => {
    window.history.replaceState(null, '', '/?tod=sunrise')
    try {
      const { unmount } = render(<WeatherBackground season="autumn" weather={baseWeather} />)
      expect(document.documentElement.dataset.timeofday).toBe('sunrise')
      unmount()
    } finally {
      window.history.replaceState(null, '', '/')
      delete document.documentElement.dataset.timeofday
    }
  })
})

describe('living accent cycle (round 10)', () => {
  beforeEach(() => {
    // Fake performance too: the scheduler's deadlines run on
    // performance.now(), so the cycle only advances under fake
    // timers if the clock is faked as well.
    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance'],
    })
  })
  afterEach(() => {
    vi.useRealTimers()
    document.body.innerHTML = ''
    delete document.documentElement.dataset.season
    delete document.documentElement.dataset.timeofday
  })

  it('enrolls hosts with a random slot and cycles leaving → gone → landing → settled', () => {
    const host = document.createElement('button')
    host.className = 'btn-primary'
    host.textContent = 'Save'
    document.body.appendChild(host)
    const { unmount } = render(<WeatherBackground season="autumn" weather={baseWeather} />)
    const slot = host.getAttribute('data-accent-slot')
    expect(slot).not.toBeNull()
    expect(['0', '1', '2', '3']).toContain(slot)
    // Advance one tick at a time until the expected phase shows —
    // the settled/gone waits are random (4–20s / 5–18s), so a fixed
    // jump can land in any phase.
    const advanceUntil = (cond: () => boolean, maxMs: number) => {
      let advanced = 0
      while (!cond() && advanced < maxMs) {
        vi.advanceTimersByTime(700)
        advanced += 700
      }
      expect(cond()).toBe(true)
    }
    // Settled 4–20s, then it slides off.
    advanceUntil(() => host.classList.contains('accent-leaving'), 26000)
    // Slide-off takes 1.3s; then the mark is gone.
    vi.advanceTimersByTime(2000)
    expect(host.classList.contains('accent-leaving')).toBe(false)
    expect(host.classList.contains('accent-gone')).toBe(true)
    // Gone 5–18s; then a new leaf lands (at a valid slot).
    advanceUntil(() => host.classList.contains('accent-landing'), 20000)
    expect(host.classList.contains('accent-gone')).toBe(false)
    expect(['0', '1', '2', '3']).toContain(host.getAttribute('data-accent-slot'))
    // Landing takes 0.9s; then it settles again, mark visible.
    vi.advanceTimersByTime(1500)
    expect(host.classList.contains('accent-landing')).toBe(false)
    expect(host.classList.contains('accent-gone')).toBe(false)
    expect(host.classList.contains('accent-leaving')).toBe(false)
    unmount()
  })

  it('enrolls hosts added later (navigation) via MutationObserver', async () => {
    const { unmount } = render(<WeatherBackground season="autumn" weather={baseWeather} />)
    const host = document.createElement('button')
    host.className = 'btn-ghost'
    document.body.appendChild(host)
    await vi.advanceTimersByTimeAsync(0)
    expect(host.getAttribute('data-accent-slot')).not.toBeNull()
    unmount()
  })

  it('does not start under prefers-reduced-motion', () => {
    const spy = vi.spyOn(window, 'matchMedia').mockImplementation(
      (q) =>
        ({
          matches: q === '(prefers-reduced-motion: reduce)',
          media: q,
          onchange: null,
          addListener: vi.fn(),
          removeListener: vi.fn(),
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
          dispatchEvent: vi.fn(),
        }) as unknown as MediaQueryList,
    )
    const host = document.createElement('button')
    host.className = 'btn-primary'
    document.body.appendChild(host)
    const { unmount } = render(<WeatherBackground season="autumn" weather={baseWeather} />)
    expect(host.getAttribute('data-accent-slot')).toBeNull()
    unmount()
    spy.mockRestore()
  })
})
