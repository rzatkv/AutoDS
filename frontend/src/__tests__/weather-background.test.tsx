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
