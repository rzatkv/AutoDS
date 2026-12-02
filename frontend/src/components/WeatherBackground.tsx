// Seasonal + live-weather animated background (user, 2026-12-02).
//
// The background is a SCENE, not abstract blobs: an SVG landscape of
// rolling hills and trees along the bottom of the viewport, with
// seasonal states — spring blossom, summer fruit, autumn yellow/red
// leaves, winter snow-covered trees + snowmen — plus a canvas particle
// layer on top for the live weather. The seasonal palette (aurora
// blobs + sky wash) lives in styles.css as `.app-bg[data-season=...]`
// rules; this component renders the scene and the particles.
//
// The layer is purely decorative: it lives inside the fixed,
// pointer-events:none, aria-hidden `.app-bg` div (App.tsx) behind the
// `position: relative; z-index: 1` `.layout` shell, so it can never
// intercept a click, hover or focus, and it never shifts layout
// (transform/opacity animation only, one canvas, no DOM churn per
// frame). The scene shows on ALL pages including login — the login
// container is transparent with a translucent hero-gradient wash
// (login.css), so the trees show around the form/hero, never over it.
//
// Live weather (`source === 'live'`) renders the CURRENT kind:
// snow = falling flakes, rain = streaks angled by the wind,
// cloudy = slow soft cloud shapes, clear = warm glow + light rays,
// thunder = rain + an occasional lightning flash, fog = slow fog banks.
// Wind always pushes particles sideways; above ~20 km/h visible wind
// streaks join in. Wind direction follows Open-Meteo's convention
// (direction the wind comes FROM); particles drift toward the opposite
// bearing.
//
// STORM (derived here, no core change — WeatherKind has no 'storm'):
// `kind === 'thunder'` OR (`kind === 'rain'` AND wind >= 40 km/h).
// A storm means strong wind + heavy rain + dark clouds, and the scene
// darkens (styles.css `.app-bg[data-weather='storm']`).
//
// Season-only mode (`source === 'season-only'`, i.e. the Open-Meteo
// fetch failed) shows the seasonal scene + gentle seasonal ambience
// ONLY — autumn leaves, spring petals, summer light motes, winter faint
// slow motes. It never fakes precipitation, wind streaks or a storm.
//
// Button accents (styles.css, `html[data-season=...] .btn-primary`):
// a small seasonal mark on primary buttons (incl. the login submit) —
// snow cap in winter, leaf in autumn, fruit in summer, blossom in
// spring. ~14–18px, corner, pointer-events:none, never over the label.
// This component publishes the season on <html> so the CSS can use it.
//
// Reduced motion: no canvas loop at all — the static seasonal scene +
// gradient is the whole background. The loop also pauses while the tab
// is hidden. Particle counts are capped by viewport area with a smaller
// phone budget.
import { useEffect, useRef } from 'react'
import type { Season, WeatherKind, WeatherState } from '../weather'

export interface WeatherBackgroundProps {
  season: Season
  weather: WeatherState
}

/** Display weather for CSS/canvas: 'storm' is derived, never stored. */
export type WeatherDisplayKind = WeatherKind | 'storm' | 'season-only'

export function isStormWeather(weather: WeatherState): boolean {
  if (weather.source !== 'live') return false
  if (weather.kind === 'thunder') return true
  return weather.kind === 'rain' && weather.windSpeedKmh >= 40
}

export function getWeatherDisplayKind(weather: WeatherState): WeatherDisplayKind {
  if (weather.source !== 'live') return 'season-only'
  return isStormWeather(weather) ? 'storm' : weather.kind
}

type ParticleKind =
  | 'flake'
  | 'drop'
  | 'cloud'
  | 'fogbank'
  | 'mote'
  | 'leaf'
  | 'petal'
  | 'streak'

interface Particle {
  kind: ParticleKind
  x: number
  y: number
  vx: number
  vy: number
  size: number
  alpha: number
  rot: number
  vr: number
  sway: number
  swayPhase: number
  hue: number
}

const WIND_STREAK_THRESHOLD_KMH = 20
const rand = (min: number, max: number) => min + Math.random() * (max - min)

function windVector(windSpeedKmh: number, windDirectionDeg: number): { x: number; y: number } {
  // Open-Meteo wind_direction_10m is the direction the wind comes FROM
  // (degrees clockwise from north); the blow-toward bearing is +180.
  const toward = ((windDirectionDeg + 180) % 360) * (Math.PI / 180)
  // px/s at 60fps scale: 1 km/h ≈ 1.1 px/s of horizontal drift.
  const speed = windSpeedKmh * 1.1
  return { x: Math.sin(toward) * speed, y: -Math.cos(toward) * speed }
}

/* ------------------------------------------------------------------ scene
 * One tree = trunk + a 3-circle canopy. Seasonal dressing is toggled
 * purely by CSS (styles.css .weather-scene[data-season=...]): snow
 * caps + snowmen only in winter, fruit only in summer, blossoms only
 * in spring, yellow/red canopies in autumn. Coordinates are in the
 * 1440x300 viewBox; the svg is anchored to the bottom of the viewport
 * (preserveAspectRatio xMidYMax slice). */
function Tree({ x, y, s, variant }: { x: number; y: number; s: number; variant: 'a' | 'b' | 'c' }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`} aria-hidden="true">
      <rect className="tree-trunk" x={-7} y={-52} width={14} height={52} rx={4} />
      <g className={`tree-canopy tree-canopy-${variant}`}>
        <circle cx={-26} cy={-62} r={28} />
        <circle cx={26} cy={-58} r={24} />
        <circle cx={0} cy={-88} r={32} />
      </g>
      <g className="tree-snow" fill="#ffffff">
        <ellipse cx={-26} cy={-86} rx={26} ry={10} />
        <ellipse cx={0} cy={-116} rx={28} ry={11} />
        <ellipse cx={26} cy={-79} rx={22} ry={9} />
      </g>
      <g className="tree-fruit">
        <circle cx={-20} cy={-70} r={5} fill="#dc2626" />
        <circle cx={8} cy={-95} r={5} fill="#f59e0b" />
        <circle cx={24} cy={-60} r={5} fill="#dc2626" />
        <circle cx={-2} cy={-55} r={5} fill="#ef4444" />
        <circle cx={18} cy={-85} r={5} fill="#f59e0b" />
      </g>
      <g className="tree-blossom">
        <circle cx={-20} cy={-70} r={4.5} fill="#f9a8d4" />
        <circle cx={8} cy={-95} r={4.5} fill="#ffffff" />
        <circle cx={24} cy={-60} r={4.5} fill="#f9a8d4" />
        <circle cx={-2} cy={-55} r={4.5} fill="#fbcfe8" />
        <circle cx={18} cy={-85} r={4.5} fill="#ffffff" />
        <circle cx={-32} cy={-52} r={4} fill="#f9a8d4" />
      </g>
    </g>
  )
}

function Snowman({ x, y, s }: { x: number; y: number; s: number }) {
  return (
    <g
      className="snowman"
      transform={`translate(${x} ${y}) scale(${s})`}
      fill="#f8fafc"
      stroke="#cbd5e1"
      strokeWidth={1}
      aria-hidden="true"
    >
      <line x1={-14} y1={-48} x2={-30} y2={-62} stroke="#7c4a21" strokeWidth={2.5} />
      <line x1={14} y1={-48} x2={30} y2={-64} stroke="#7c4a21" strokeWidth={2.5} />
      <circle cx={0} cy={-20} r={20} />
      <circle cx={0} cy={-48} r={14} />
      <circle cx={0} cy={-68} r={10} />
      <polygon points="0,-68 15,-64 0,-60" fill="#f97316" stroke="none" />
      <circle cx={-3.5} cy={-71} r={1.5} fill="#1e293b" stroke="none" />
      <circle cx={3.5} cy={-71} r={1.5} fill="#1e293b" stroke="none" />
      <circle cx={0} cy={-52} r={1.8} fill="#1e293b" stroke="none" />
      <circle cx={0} cy={-44} r={1.8} fill="#1e293b" stroke="none" />
      <circle cx={0} cy={-24} r={1.8} fill="#1e293b" stroke="none" />
      <rect x={-11} y={-60} width={22} height={5} rx={2.5} fill="#dc2626" stroke="none" />
    </g>
  )
}

function Scene({ season }: { season: Season }) {
  return (
    <svg
      className="weather-scene"
      data-season={season}
      data-testid="weather-scene"
      viewBox="0 0 1440 300"
      preserveAspectRatio="xMidYMax slice"
      aria-hidden="true"
    >
      {/* Rolling hills: back row first, front row over it. */}
      <path className="ground-back" d="M0,215 Q360,155 720,208 T1440,198 V300 H0 Z" />
      <path className="ground-front" d="M0,252 Q400,212 800,246 T1440,242 V300 H0 Z" />
      {/* Back row of trees (smaller, higher on the hill). */}
      <Tree x={180} y={212} s={0.62} variant="b" />
      <Tree x={430} y={205} s={0.55} variant="a" />
      <Tree x={760} y={210} s={0.6} variant="c" />
      <Tree x={1060} y={204} s={0.55} variant="b" />
      <Tree x={1300} y={212} s={0.62} variant="a" />
      {/* Front row of trees. */}
      <Tree x={90} y={272} s={1.05} variant="a" />
      <Tree x={330} y={280} s={0.85} variant="c" />
      <Tree x={590} y={276} s={1.15} variant="b" />
      <Tree x={880} y={282} s={0.9} variant="a" />
      <Tree x={1230} y={278} s={1.05} variant="c" />
      {/* Winter snowmen, tucked between the front trees. */}
      <Snowman x={1010} y={288} s={0.9} />
      <Snowman x={1400} y={290} s={0.7} />
      {/* Tiny ground flowers (spring/summer only, via CSS). */}
      <g className="ground-flower" fill="#f9a8d4">
        <circle cx={220} cy={288} r={3} />
        <circle cx={700} cy={292} r={3} />
        <circle cx={1150} cy={290} r={3} />
        <circle cx={60} cy={294} r={3} />
        <circle cx={1360} cy={294} r={3} />
      </g>
      <g className="ground-flower" fill="#fbbf24">
        <circle cx={420} cy={290} r={3} />
        <circle cx={960} cy={294} r={3} />
        <circle cx={1280} cy={292} r={3} />
      </g>
    </svg>
  )
}

export default function WeatherBackground({ season, weather }: WeatherBackgroundProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  // Publish the season on <html> so the button-accent CSS
  // (styles.css `html[data-season=...] .btn-primary`) can use it.
  useEffect(() => {
    document.documentElement.dataset.season = season
    return () => {
      delete document.documentElement.dataset.season
    }
  }, [season])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
    // Reduced motion: static seasonal scene + gradient only — no canvas
    // loop, no particles (the canvas stays blank and transparent).
    if (reduced.matches) return undefined

    const storm = isStormWeather(weather)
    let raf = 0
    let running = false
    let stopped = false
    let width = 0
    let height = 0
    let dpr = 1
    let last = 0
    let nextFlashIn = rand(6000, 12000)
    let flashAt = 0
    let flashUntil = 0
    let particles: Particle[] = []
    let dark = document.documentElement.dataset.theme === 'dark'

    const resize = () => {
      const parent = canvas.parentElement
      const w = parent ? parent.clientWidth : window.innerWidth
      const h = parent ? parent.clientHeight : window.innerHeight
      dpr = Math.min(window.devicePixelRatio || 1, 2)
      width = Math.max(1, w)
      height = Math.max(1, h)
      canvas.width = Math.round(width * dpr)
      canvas.height = Math.round(height * dpr)
      canvas.style.width = `${width}px`
      canvas.style.height = `${height}px`
      build()
    }

    // Particle budget: capped by viewport area; phones get a smaller cap
    // so a 412px screen never pays desktop particle counts.
    const budget = (per: number, phoneMax: number, desktopMax: number) => {
      const area = width * height
      const cap = width < 640 ? phoneMax : desktopMax
      return Math.min(cap, Math.max(8, Math.round(area / per)))
    }

    const spawn = (kind: ParticleKind, initY?: number): Particle => {
      const wind = windVector(weather.windSpeedKmh, weather.windDirectionDeg)
      const base: Particle = {
        kind,
        x: rand(0, width),
        y: initY ?? rand(0, height),
        vx: 0,
        vy: 0,
        size: 2,
        alpha: 0.8,
        rot: rand(0, Math.PI * 2),
        vr: rand(-0.6, 0.6),
        sway: rand(0.2, 0.9),
        swayPhase: rand(0, Math.PI * 2),
        hue: 0,
      }
      switch (kind) {
        case 'flake':
          base.size = rand(1.5, 3.5)
          base.vy = rand(24, 60)
          base.vx = wind.x * 0.55
          base.alpha = rand(0.5, 0.9)
          break
        case 'drop':
          base.size = rand(13, 22)
          // Storm rain falls faster and harder.
          base.vy = storm ? rand(680, 980) : rand(520, 780)
          base.vx = wind.x * 1.6
          base.alpha = storm ? rand(0.45, 0.7) : rand(0.35, 0.6)
          break
        case 'cloud':
          base.size = rand(170, 320)
          base.y = rand(0, height * 0.7)
          base.vx = rand(6, 16) * (wind.x >= 0 ? 1 : -1) + wind.x * 0.25
          base.vy = 0
          // Storm clouds are darker and heavier.
          base.alpha = storm ? rand(0.22, 0.32) : rand(0.08, 0.15)
          break
        case 'fogbank':
          base.size = rand(280, 520)
          base.y = rand(height * 0.25, height * 0.95)
          base.vx = rand(4, 10) * (wind.x >= 0 ? 1 : -1) + wind.x * 0.2
          base.vy = 0
          base.alpha = rand(0.05, 0.1)
          break
        case 'mote':
          base.size = rand(1, 2.6)
          base.vy = rand(-8, -3)
          base.vx = wind.x * 0.3 + rand(-6, 6)
          base.alpha = rand(0.25, 0.6)
          break
        case 'leaf':
          base.size = rand(4, 7)
          base.vy = rand(28, 55)
          base.vx = wind.x * 0.5
          base.alpha = rand(0.55, 0.9)
          base.hue = [14, 28, 0, 38][Math.floor(rand(0, 4))] // orange/amber/red
          break
        case 'petal':
          base.size = rand(3, 5.5)
          base.vy = rand(18, 38)
          base.vx = wind.x * 0.4
          base.alpha = rand(0.5, 0.85)
          break
        case 'streak':
          base.size = rand(40, 95)
          base.y = rand(0, height)
          base.vx = (wind.x >= 0 ? 1 : -1) * rand(260, 420) + wind.x
          base.vy = 0
          base.alpha = rand(0.1, 0.2)
          break
      }
      return base
    }

    const build = () => {
      particles = []
      const live = weather.source === 'live'
      const kind: WeatherKind = weather.kind
      const push = (k: ParticleKind, n: number) => {
        for (let i = 0; i < n; i++) particles.push(spawn(k))
      }
      if (live) {
        if (kind === 'snow') push('flake', budget(9000, 60, 130))
        if (kind === 'rain' || kind === 'thunder') {
          // Storm: ~60% more drops, falling faster (see spawn).
          push('drop', storm ? budget(4500, 110, 220) : budget(7000, 70, 140))
        }
        if (kind === 'cloudy') push('cloud', 6)
        // Storm: a bank of dark clouds rolls over the scene.
        if (storm) push('cloud', 5)
        if (kind === 'fog') push('fogbank', 7)
        if (kind === 'clear') push('mote', budget(40000, 18, 26))
        if (weather.windSpeedKmh >= WIND_STREAK_THRESHOLD_KMH) {
          push('streak', budget(60000, 8, 14))
        }
      } else {
        // Season-only: gentle seasonal ambience only — never fake
        // precipitation, wind streaks or a storm.
        if (season === 'autumn') push('leaf', budget(35000, 16, 28))
        else if (season === 'spring') push('petal', budget(35000, 16, 28))
        else if (season === 'summer') push('mote', budget(40000, 18, 26))
        else push('mote', budget(70000, 10, 16))
      }
    }

    const draw = (p: Particle, t: number) => {
      const swayX = Math.sin(t / 1000 + p.swayPhase) * p.sway * 14
      if (p.kind === 'flake') {
        ctx.beginPath()
        ctx.arc(p.x + swayX, p.y, p.size, 0, Math.PI * 2)
        ctx.fillStyle = `rgba(255,255,255,${p.alpha})`
        ctx.fill()
      } else if (p.kind === 'drop') {
        // Streak angled by the wind: the fall direction, not vertical.
        const len = p.size
        const dx = (p.vx / Math.max(1, Math.abs(p.vy))) * len
        ctx.beginPath()
        ctx.moveTo(p.x, p.y)
        ctx.lineTo(p.x + dx, p.y + len)
        ctx.strokeStyle = dark
          ? `rgba(165,180,252,${p.alpha})`
          : `rgba(100,130,190,${p.alpha})`
        ctx.lineWidth = 1.2
        ctx.stroke()
      } else if (p.kind === 'cloud' || p.kind === 'fogbank') {
        const r = p.size / 2
        const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r)
        // Storm clouds are slate-grey; ordinary clouds are white.
        const col =
          p.kind === 'cloud' && storm ? '71,85,105' : dark ? '226,232,255' : '255,255,255'
        g.addColorStop(0, `rgba(${col},${p.alpha})`)
        g.addColorStop(1, `rgba(${col},0)`)
        ctx.fillStyle = g
        ctx.beginPath()
        ctx.ellipse(p.x, p.y, r, r * 0.42, 0, 0, Math.PI * 2)
        ctx.fill()
      } else if (p.kind === 'mote') {
        ctx.beginPath()
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2)
        const warm = season === 'winter' || weather.source !== 'live'
        ctx.fillStyle = warm
          ? `rgba(253,230,138,${p.alpha})`
          : `rgba(255,255,255,${p.alpha})`
        ctx.fill()
      } else if (p.kind === 'leaf') {
        ctx.save()
        ctx.translate(p.x + swayX, p.y)
        ctx.rotate(p.rot)
        ctx.fillStyle = `hsla(${p.hue}, 85%, 45%, ${p.alpha})`
        ctx.beginPath()
        ctx.ellipse(0, 0, p.size, p.size * 0.55, 0, 0, Math.PI * 2)
        ctx.fill()
        ctx.restore()
      } else if (p.kind === 'petal') {
        ctx.save()
        ctx.translate(p.x + swayX, p.y)
        ctx.rotate(p.rot)
        ctx.fillStyle = `rgba(249,168,212,${p.alpha})`
        ctx.beginPath()
        ctx.ellipse(0, 0, p.size, p.size * 0.6, 0, 0, Math.PI * 2)
        ctx.fill()
        ctx.restore()
      } else if (p.kind === 'streak') {
        ctx.beginPath()
        ctx.moveTo(p.x, p.y)
        ctx.lineTo(p.x + p.size, p.y + p.size * 0.04)
        ctx.strokeStyle = dark
          ? `rgba(226,232,255,${p.alpha})`
          : `rgba(255,255,255,${p.alpha})`
        ctx.lineWidth = 1.4
        ctx.stroke()
      }
    }

    const step = (now: number) => {
      if (stopped || !running) return
      const dt = Math.min(0.05, (now - last) / 1000 || 0.016)
      last = now
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, width, height)

      // Sunny: warm glow + slow light rays from the top corner.
      if (weather.source === 'live' && weather.kind === 'clear') {
        const gx = width * 0.82
        const gy = height * 0.12
        const glow = ctx.createRadialGradient(gx, gy, 0, gx, gy, Math.max(width, height) * 0.55)
        glow.addColorStop(0, dark ? 'rgba(253,224,71,0.16)' : 'rgba(253,224,71,0.22)')
        glow.addColorStop(1, 'rgba(253,224,71,0)')
        ctx.fillStyle = glow
        ctx.fillRect(0, 0, width, height)
        ctx.save()
        ctx.translate(gx, gy)
        ctx.rotate(Math.sin(now / 9000) * 0.12)
        ctx.fillStyle = dark ? 'rgba(253,224,71,0.05)' : 'rgba(253,224,71,0.07)'
        for (let i = 0; i < 5; i++) {
          ctx.rotate((Math.PI * 2) / 5)
          ctx.beginPath()
          ctx.moveTo(0, 0)
          ctx.lineTo(Math.max(width, height), -26)
          ctx.lineTo(Math.max(width, height), 26)
          ctx.closePath()
          ctx.fill()
        }
        ctx.restore()
      }

      // Thunder: an occasional brief lightning flash.
      if (weather.source === 'live' && weather.kind === 'thunder') {
        nextFlashIn -= dt * 1000
        if (nextFlashIn <= 0) {
          flashAt = now
          flashUntil = now + 220
          nextFlashIn = rand(6000, 13000)
        }
        if (now < flashUntil) {
          const age = (now - flashAt) / 220
          ctx.fillStyle = `rgba(255,255,255,${(0.16 * (1 - age)).toFixed(3)})`
          ctx.fillRect(0, 0, width, height)
        }
      }

      for (let i = 0; i < particles.length; i++) {
        const p = particles[i]
        p.rot += p.vr * dt
        p.x += p.vx * dt
        p.y += p.vy * dt
        // Wrap around the edges so the field stays full.
        const margin = p.size + 30
        if (p.kind === 'cloud' || p.kind === 'fogbank' || p.kind === 'streak') {
          if (p.vx >= 0 && p.x - margin > width) p.x = -margin
          else if (p.vx < 0 && p.x + margin < 0) p.x = width + margin
          if (p.y < -margin || p.y > height + margin) p.y = rand(0, height)
        } else {
          if (p.y > height + margin) {
            Object.assign(p, spawn(p.kind, -margin))
          }
          if (p.x < -margin) p.x = width + margin
          else if (p.x > width + margin) p.x = -margin
        }
        draw(p, now)
      }
      raf = requestAnimationFrame(step)
    }

    const start = () => {
      if (stopped || running || document.hidden) return
      running = true
      last = performance.now()
      raf = requestAnimationFrame(step)
    }
    const stop = () => {
      running = false
      cancelAnimationFrame(raf)
    }
    const onVisibility = () => {
      if (document.hidden) stop()
      else start()
    }
    // Theme changes re-tint the canvas particles (rain/fog/motes).
    const themeObserver = new MutationObserver(() => {
      const next = document.documentElement.dataset.theme === 'dark'
      if (next !== dark) {
        dark = next
        build()
      }
    })
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })

    resize()
    start()
    window.addEventListener('resize', resize)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      stopped = true
      stop()
      window.removeEventListener('resize', resize)
      document.removeEventListener('visibilitychange', onVisibility)
      themeObserver.disconnect()
    }
  }, [season, weather])

  return (
    <>
      {/* Seasonal aurora base (styles.css .app-bg-blob, tinted per
          data-season on .app-bg). The scene paints above it. */}
      <span className="app-bg-blob app-bg-blob-1" />
      <span className="app-bg-blob app-bg-blob-2" />
      <span className="app-bg-blob app-bg-blob-3" />
      <Scene season={season} />
      <canvas
        ref={canvasRef}
        className="weather-canvas"
        data-testid="weather-canvas"
        data-season={season}
        data-weather={getWeatherDisplayKind(weather)}
        aria-hidden="true"
      />
    </>
  )
}
