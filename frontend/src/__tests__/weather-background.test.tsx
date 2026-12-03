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
  getWeatherDisplayKind,
  isStormWeather,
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
