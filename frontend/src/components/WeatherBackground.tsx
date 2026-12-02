// Seasonal + live-weather animated background (user, 2026-12-02).
//
// The background is a SCENE, not abstract blobs: a natural landscape
// — layered mountain ridges with atmospheric depth behind rolling
// hills and organic, layered trees along the bottom of the viewport —
// with seasonal states: spring blossom, summer fruit, autumn
// yellow/red leaves, winter snow-covered trees + snowmen and
// snow-capped peaks. The trees are drawn as natural, layered foliage
// (bumpy organic canopy paths in darker/mid/lighter tones, varied
// broadleaf / pine / round shapes and sizes), not flat cartoon
// circles or triangles. The seasonal palette (aurora blobs + sky
// wash) lives in styles.css as `.app-bg[data-season=...]` rules;
// this component renders the scene and the particles, and the
// mountain + foliage-layer colors live in weather-motion.css.
//
// MOTION (user, 2026-12-02): the scene is alive, gently — the tree
// canopies sway (weather-motion.css, transform/opacity only, so it
// can never shift layout or intercept a click), soft clouds drift
// slowly across the sky band, and the canvas particles fall/drift.
// Decorative only; nothing here affects function, clicks or text
// readability.
//
// WEATHER VISIBILITY (user, 2026-12-02): the precipitation and the
// seasonal ambience must be FELT, not faint — snowflakes are bigger,
// more opaque and more numerous (with a soft halo so each flake
// covers real pixels), and the season-only leaves/petals/motes are
// likewise denser and more visible. Particle counts stay capped by
// viewport area with a smaller phone budget, and per-particle colors
// are precomputed at spawn so the frame loop allocates nothing per
// particle per frame.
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
// Seasonal accents (styles.css, `html[data-season=...]`):
// a small seasonal mark on ALL UI elements — buttons, nav items,
// widgets, cards, icons — EXCEPT text: snow cap in winter, leaf in
// autumn, fruit in summer, blossom in spring. ~14–22px, top edge or
// corner, pointer-events:none, never over the label or any text.
// This component publishes the season on <html> so the CSS can use it.
//
// Reduced motion: no canvas loop at all — the static seasonal scene +
// gradient is the whole background. The loop also pauses while the tab
// is hidden. Particle counts are capped by viewport area with a smaller
// phone budget. The CSS scene motion (tree sway, cloud drift) has its
// own kill-switch in weather-motion.css (prefers-reduced-motion).
import { useEffect, useRef } from 'react'
import type { Season, WeatherKind, WeatherState } from '../weather'
import './weather-motion.css'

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
  /** Precomputed fill/stroke color (set at spawn) — the frame loop
   * must not allocate a template string per particle per frame. */
  style: string
  /** Soft outer-glow color for flakes ('' when the kind has none). */
  halo: string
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
 * Natural trees: layered, organic foliage — never flat circles or
 * triangles. Each tree is drawn from bumpy bezier canopy paths in
 * three tones (back layer darkened, main layer, light layer) via the
 * .canopy-back/.canopy-light brightness filters in weather-motion.css,
 * so the per-season variant colors from styles.css (.tree-canopy-a/b/c)
 * automatically get layered depth. Three shapes: broadleaf (layered
 * rounded canopy), pine (stacked scalloped tiers) and round shrub
 * (low wide canopy). Coordinates are tree-local (origin at the trunk
 * base); the svg is anchored to the bottom of the viewport
 * (preserveAspectRatio xMidYMax slice). */
const BROADLEAF_D =
  'M -54,-68 C -66,-76 -68,-92 -56,-100 C -62,-114 -46,-126 -32,-120 ' +
  'C -30,-134 -10,-138 2,-130 C 12,-140 30,-136 34,-122 C 48,-126 60,-114 ' +
  '54,-102 C 66,-94 64,-78 52,-72 C 60,-60 48,-48 34,-52 C 28,-40 10,-38 ' +
  '-2,-46 C -14,-38 -32,-42 -36,-52 C -48,-46 -56,-56 -54,-68 Z'
const PINE_TIER_D =
  'M -46,-8 C -52,-18 -42,-28 -30,-27 C -32,-37 -18,-43 0,-40 ' +
  'C 8,-48 24,-46 27,-36 C 39,-38 49,-28 45,-18 C 53,-12 45,-3 33,-5 ' +
  'C 25,1 11,-1 0,-3 C -12,1 -25,0 -33,-4 C -43,-2 -48,-3 -46,-8 Z'

function Tree({ x, y, s, variant }: { x: number; y: number; s: number; variant: 'a' | 'b' | 'c' }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`} aria-hidden="true">
      {variant === 'a' && (
        <>
          <path className="tree-trunk" d="M -7,2 L -4,-52 L 0,-70 L 4,-52 L 8,2 Z" />
          {/* The canopy group sways (weather-motion.css, transform
              only); the seasonal dressing lives INSIDE it so snow /
              fruit / blossom move with the canopy instead of
              detaching from it. */}
          <g className="tree-canopy tree-canopy-a">
            <path className="canopy-back" d={BROADLEAF_D} transform="translate(4,6) scale(1.07)" />
            <path className="canopy-main" d={BROADLEAF_D} />
            <path className="canopy-light" d={BROADLEAF_D} transform="translate(-8,-16) scale(0.62)" />
            <g className="tree-snow" fill="#ffffff">
              <ellipse cx={-30} cy={-118} rx={24} ry={9} />
              <ellipse cx={5} cy={-132} rx={26} ry={10} />
              <ellipse cx={32} cy={-112} rx={20} ry={8} />
            </g>
            <g className="tree-fruit">
              <circle cx={-20} cy={-80} r={5} fill="#dc2626" />
              <circle cx={8} cy={-105} r={5} fill="#f59e0b" />
              <circle cx={24} cy={-70} r={5} fill="#dc2626" />
              <circle cx={-2} cy={-60} r={5} fill="#ef4444" />
              <circle cx={18} cy={-95} r={5} fill="#f59e0b" />
              <circle cx={-35} cy={-95} r={4.5} fill="#f59e0b" />
            </g>
            <g className="tree-blossom">
              <circle cx={-20} cy={-80} r={4.5} fill="#f9a8d4" />
              <circle cx={8} cy={-105} r={4.5} fill="#ffffff" />
              <circle cx={24} cy={-70} r={4.5} fill="#f9a8d4" />
              <circle cx={-2} cy={-60} r={4.5} fill="#fbcfe8" />
              <circle cx={18} cy={-95} r={4.5} fill="#ffffff" />
              <circle cx={-35} cy={-95} r={4} fill="#f9a8d4" />
            </g>
          </g>
        </>
      )}
      {variant === 'b' && (
        <>
          <path className="tree-trunk" d="M -5,2 L -3,-16 L 0,-20 L 3,-16 L 5,2 Z" />
          <g className="tree-canopy tree-canopy-b">
            <path className="canopy-back" d={PINE_TIER_D} transform="translate(0,0) scale(1.15)" />
            <path className="canopy-main" d={PINE_TIER_D} transform="translate(0,-44) scale(0.95)" />
            <path className="canopy-light" d={PINE_TIER_D} transform="translate(0,-82) scale(0.7)" />
            <path className="canopy-light" d={PINE_TIER_D} transform="translate(0,-106) scale(0.42)" />
            <g className="tree-snow" fill="#ffffff">
              <ellipse cx={0} cy={-4} rx={30} ry={6} />
              <ellipse cx={0} cy={-47} rx={23} ry={5} />
              <ellipse cx={0} cy={-84} rx={16} ry={4.5} />
              <ellipse cx={0} cy={-107} rx={10} ry={3.5} />
            </g>
          </g>
        </>
      )}
      {variant === 'c' && (
        <>
          <path className="tree-trunk" d="M -6,2 L -4,-24 L 0,-32 L 4,-24 L 6,2 Z" />
          <g className="tree-canopy tree-canopy-c">
            <path className="canopy-back" d={BROADLEAF_D} transform="translate(6,10) scale(1.12,0.9)" />
            <path className="canopy-main" d={BROADLEAF_D} transform="translate(0,4) scale(1.05,0.82)" />
            <path className="canopy-light" d={BROADLEAF_D} transform="translate(-10,-12) scale(0.6,0.55)" />
            <g className="tree-snow" fill="#ffffff">
              <ellipse cx={-28} cy={-96} rx={22} ry={8} />
              <ellipse cx={4} cy={-106} rx={24} ry={9} />
              <ellipse cx={30} cy={-92} rx={18} ry={7} />
            </g>
            <g className="tree-fruit">
              <circle cx={-18} cy={-66} r={4.5} fill="#dc2626" />
              <circle cx={8} cy={-88} r={4.5} fill="#f59e0b" />
              <circle cx={22} cy={-60} r={4.5} fill="#dc2626" />
              <circle cx={-2} cy={-52} r={4.5} fill="#ef4444" />
            </g>
            <g className="tree-blossom">
              <circle cx={-18} cy={-66} r={4} fill="#f9a8d4" />
              <circle cx={8} cy={-88} r={4} fill="#ffffff" />
              <circle cx={22} cy={-60} r={4} fill="#f9a8d4" />
              <circle cx={-2} cy={-52} r={4} fill="#fbcfe8" />
            </g>
          </g>
        </>
      )}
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
      {/* Layered mountain ridges behind everything (user, 2026-12-02):
          a farther, lighter ridge and a nearer, deeper one for
          atmospheric depth; the far ridge drifts almost imperceptibly
          (weather-motion.css). Snow-capped peaks in winter only
          (.mountain-snow, weather-motion.css). The ridges extend past
          both edges (-20/1460) so the slow drift never opens a gap.
          Colors per season live in weather-motion.css. */}
      <path
        className="mountain-far"
        d="M -20,205 L 70,150 L 130,175 L 210,95 L 280,160 L 350,120 L 430,175 L 520,80 L 600,150 L 680,110 L 770,170 L 860,65 L 940,140 L 1020,100 L 1110,165 L 1200,85 L 1280,145 L 1360,105 L 1460,155 L 1460,300 L -20,300 Z"
      />
      <path
        className="mountain-near"
        d="M -20,215 L 90,165 L 180,190 L 290,120 L 380,175 L 480,140 L 580,190 L 700,125 L 800,180 L 920,135 L 1030,185 L 1140,130 L 1250,180 L 1350,140 L 1460,175 L 1460,300 L -20,300 Z"
      />
      <g className="mountain-snow" fill="#ffffff">
        <path d="M 176,121 L 210,95 L 244,121 L 227,111 L 215,117 L 206,111 L 191,118 Z" />
        <path d="M 484,108 L 520,80 L 556,108 L 538,97 L 526,102 L 514,96 L 501,105 Z" />
        <path d="M 822,95 L 860,65 L 898,95 L 879,83 L 866,89 L 854,82 L 840,91 Z" />
        <path d="M 1166,111 L 1200,85 L 1234,111 L 1217,101 L 1205,107 L 1193,100 L 1181,108 Z" />
        <path d="M 260,140 L 290,120 L 320,140 L 305,132 L 295,137 L 284,131 L 273,137 Z" />
        <path d="M 668,147 L 700,125 L 732,147 L 716,138 L 705,143 L 694,137 L 682,143 Z" />
        <path d="M 890,155 L 920,135 L 950,155 L 935,147 L 925,152 L 914,146 L 903,152 Z" />
        <path d="M 1110,150 L 1140,130 L 1170,150 L 1155,142 L 1145,147 L 1134,141 L 1123,147 Z" />
      </g>
      {/* Soft sky clouds drifting slowly across the scene (weather-
          motion.css, transform only). The ellipses carry absolute
          coordinates; the CSS animation only translates the group,
          so the drift never fights a transform attribute. Decorative
          sky band above the hills; they never sit over content. */}
      <g className="scene-cloud scene-cloud-1" fill="#ffffff">
        <ellipse cx={300} cy={62} rx={64} ry={20} />
        <ellipse cx={258} cy={72} rx={40} ry={15} />
        <ellipse cx={346} cy={71} rx={44} ry={16} />
        <ellipse cx={304} cy={48} rx={38} ry={15} />
      </g>
      <g className="scene-cloud scene-cloud-2" fill="#ffffff">
        <ellipse cx={900} cy={38} rx={52} ry={16} />
        <ellipse cx={866} cy={46} rx={32} ry={12} />
        <ellipse cx={936} cy={45} rx={34} ry={13} />
      </g>
      <g className="scene-cloud scene-cloud-3" fill="#ffffff">
        <ellipse cx={1250} cy={96} rx={80} ry={22} />
        <ellipse cx={1198} cy={107} rx={48} ry={17} />
        <ellipse cx={1306} cy={106} rx={50} ry={18} />
        <ellipse cx={1250} cy={80} rx={44} ry={16} />
      </g>
      {/* Rolling hills: back row first, front row over it. */}
      <path className="ground-back" d="M0,215 Q360,155 720,208 T1440,198 V300 H0 Z" />
      <path className="ground-front" d="M0,252 Q400,212 800,246 T1440,242 V300 H0 Z" />
      {/* Back row of trees (smaller, higher on the hill) — mixed
          shapes: pine, broadleaf, round shrub, pine, broadleaf. */}
      <Tree x={180} y={212} s={0.62} variant="b" />
      <Tree x={430} y={205} s={0.55} variant="a" />
      <Tree x={760} y={210} s={0.6} variant="c" />
      <Tree x={1060} y={204} s={0.55} variant="b" />
      <Tree x={1300} y={212} s={0.62} variant="a" />
      {/* Front row of trees — broadleaf, pine, round shrub, broadleaf,
          pine, at varied sizes. */}
      <Tree x={90} y={272} s={1.05} variant="a" />
      <Tree x={330} y={280} s={0.85} variant="b" />
      <Tree x={590} y={276} s={1.15} variant="c" />
      <Tree x={880} y={282} s={0.9} variant="a" />
      <Tree x={1230} y={278} s={1.05} variant="b" />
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

  // Publish the season on <html> so the all-elements seasonal-accent CSS
  // (styles.css `html[data-season=...]`) can use it.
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
        style: '',
        halo: '',
      }
      switch (kind) {
        case 'flake':
          // Big, bright, clearly falling: radius up to 6px plus a
          // soft halo so each flake covers real pixels even on a
          // light sky (the old 1.5–3.5px faint flakes were nearly
          // invisible in stills: 9/16,480 sky pixels changed in 5s).
          base.size = rand(2.5, 6)
          base.vy = rand(30, 72)
          base.vx = wind.x * 0.55
          base.alpha = rand(0.75, 1)
          base.style = `rgba(255,255,255,${base.alpha.toFixed(2)})`
          base.halo = `rgba(255,255,255,${(base.alpha * 0.22).toFixed(2)})`
          break
        case 'drop':
          base.size = rand(13, 22)
          // Storm rain falls faster and harder.
          base.vy = storm ? rand(680, 980) : rand(520, 780)
          base.vx = wind.x * 1.6
          base.alpha = storm ? rand(0.55, 0.85) : rand(0.45, 0.75)
          base.style = dark
            ? `rgba(165,180,252,${base.alpha.toFixed(2)})`
            : `rgba(100,130,190,${base.alpha.toFixed(2)})`
          break
        case 'cloud':
          // Big, clearly visible, drifting clouds in the OPEN SKY
          // (top ~38% of the viewport, where the dashboard leaves
          // sky gaps). The old clouds (soft radial wash, alpha
          // 0.22–0.34, anywhere in the top 70%) read as nothing
          // against the light seasonal sky — the live check saw "no
          // clouds at all" even though 40k white canvas pixels were
          // present. These are larger, far more opaque (0.55–0.70)
          // and drawn as a puffy multi-lobe shape (see draw), so
          // they read as clouds. The live demo is overcast, so
          // these are the clouds the user actually sees.
          base.size = rand(260, 420)
          base.y = rand(0, height * 0.38)
          base.vx = rand(18, 32) * (wind.x >= 0 ? 1 : -1) + wind.x * 0.25
          base.vy = 0
          // Storm clouds are darker and heavier.
          base.alpha = storm ? rand(0.6, 0.75) : rand(0.55, 0.7)
          break
        case 'fogbank':
          base.size = rand(280, 520)
          base.y = rand(height * 0.25, height * 0.95)
          base.vx = rand(4, 10) * (wind.x >= 0 ? 1 : -1) + wind.x * 0.2
          base.vy = 0
          base.alpha = rand(0.08, 0.16)
          break
        case 'mote':
          base.size = rand(1.5, 3.4)
          base.vy = rand(-8, -3)
          base.vx = wind.x * 0.3 + rand(-6, 6)
          base.alpha = rand(0.5, 0.9)
          {
            const warm = season === 'winter' || weather.source !== 'live'
            base.style = warm
              ? `rgba(253,230,138,${base.alpha.toFixed(2)})`
              : `rgba(255,255,255,${base.alpha.toFixed(2)})`
          }
          break
        case 'leaf':
          // Big, dense, clearly falling: large saturated leaves (9–16px,
          // ~2x the old 5–9px) so the autumn leaf-fall reads across the
          // viewport instead of a few specks. Count is raised in build()
          // (~400 on desktop, ~10x the visible leaves the old budget
          // produced) so the weather is FELT, not faint.
          base.size = rand(9, 16)
          base.vy = rand(30, 60)
          base.vx = wind.x * 0.5
          base.alpha = rand(0.75, 1)
          base.hue = [14, 28, 0, 38][Math.floor(rand(0, 4))] // orange/amber/red
          base.style = `hsla(${base.hue}, 85%, 45%, ${base.alpha.toFixed(2)})`
          break
        case 'petal':
          base.size = rand(7, 12)
          base.vy = rand(20, 42)
          base.vx = wind.x * 0.4
          base.alpha = rand(0.7, 0.95)
          base.style = `rgba(249,168,212,${base.alpha.toFixed(2)})`
          break
        case 'streak':
          base.size = rand(40, 95)
          base.y = rand(0, height)
          base.vx = (wind.x >= 0 ? 1 : -1) * rand(260, 420) + wind.x
          base.vy = 0
          base.alpha = rand(0.15, 0.28)
          base.style = dark
            ? `rgba(226,232,255,${base.alpha.toFixed(2)})`
            : `rgba(255,255,255,${base.alpha.toFixed(2)})`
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
      // Clouds + fog FIRST (far background, behind the seasonal
      // ambience) so leaves/petals fall IN FRONT of them instead of
      // being dimmed by a cloud drawn over them.
      if (live) {
        // Cloudy: 7 large drifting clouds (was 8 smaller, fainter
        // ones) — the live demo is overcast, so these are the clouds
        // the user actually sees.
        if (kind === 'cloudy') push('cloud', 7)
        // Storm: a bank of dark clouds rolls over the scene.
        if (storm) push('cloud', 4)
        if (kind === 'fog') push('fogbank', 7)
      }
      // Seasonal ambience — ALWAYS, live or season-only. The season
      // is felt regardless of the live weather kind: autumn leaves
      // fall whether Open-Meteo says clear or cloudy. (Previously this
      // only ran in season-only mode, so a live demo with real weather
      // — e.g. Tehran overcast — showed NO leaves at all, and the only
      // orange dots on screen were the static CSS accent leaves on
      // nav items, which the live check rightly read as "sparse and
      // static". The previous round's local probes aborted the
      // Open-Meteo fetch, forcing season-only, so they saw leaves the
      // live demo never renders.)
      if (season === 'autumn') push('leaf', budget(2500, 150, 400))
      else if (season === 'spring') push('petal', budget(3000, 120, 320))
      else if (season === 'summer') push('mote', budget(22000, 30, 48))
      else push('mote', budget(26000, 24, 40))
      if (live) {
        // Snow: ~2.2x the old count (114 → ~256 on a 1280x800
        // desktop) on top of the bigger/brighter flakes above.
        if (kind === 'snow') push('flake', budget(4000, 140, 260))
        if (kind === 'rain' || kind === 'thunder') {
          // Storm: ~60% more drops, falling faster (see spawn).
          push('drop', storm ? budget(4500, 110, 220) : budget(7000, 70, 140))
        }
        // 'clear' needs no extra motes: the seasonal ambience above
        // already provides them in summer/winter, and autumn/spring
        // have leaves/petals instead (the season, not dust, is the
        // ambience).
        if (weather.windSpeedKmh >= WIND_STREAK_THRESHOLD_KMH) {
          push('streak', budget(60000, 8, 14))
        }
      }
    }

    const draw = (p: Particle, t: number) => {
      const swayX = Math.sin(t / 1000 + p.swayPhase) * p.sway * 14
      if (p.kind === 'flake') {
        // Soft halo first (bigger footprint so the flake reads on a
        // light sky), then the bright core. Colors are precomputed
        // at spawn — no string allocation in the frame loop.
        ctx.beginPath()
        ctx.arc(p.x + swayX, p.y, p.size * 2.3, 0, Math.PI * 2)
        ctx.fillStyle = p.halo
        ctx.fill()
        ctx.beginPath()
        ctx.arc(p.x + swayX, p.y, p.size, 0, Math.PI * 2)
        ctx.fillStyle = p.style
        ctx.fill()
      } else if (p.kind === 'drop') {
        // Streak angled by the wind: the fall direction, not vertical.
        const len = p.size
        const dx = (p.vx / Math.max(1, Math.abs(p.vy))) * len
        ctx.beginPath()
        ctx.moveTo(p.x, p.y)
        ctx.lineTo(p.x + dx, p.y + len)
        ctx.strokeStyle = p.style
        ctx.lineWidth = 1.2
        ctx.stroke()
      } else if (p.kind === 'cloud') {
        // Puffy, clearly visible cloud: several overlapping lobes
        // with a solid core (NOT a faint radial wash) so it reads
        // as a cloud against the light seasonal sky. The lobes
        // share one fill, so the silhouette is a single puffy
        // shape with a flat-ish base. Storm clouds are slate-grey;
        // ordinary clouds are white (cool white in dark theme).
        const col = storm ? '71,85,105' : dark ? '226,232,255' : '255,255,255'
        const s = p.size
        ctx.fillStyle = `rgba(${col},${p.alpha})`
        ctx.beginPath()
        ctx.ellipse(p.x, p.y, s * 0.5, s * 0.2, 0, 0, Math.PI * 2)
        ctx.fill()
        ctx.beginPath()
        ctx.arc(p.x - s * 0.26, p.y - s * 0.06, s * 0.17, 0, Math.PI * 2)
        ctx.fill()
        ctx.beginPath()
        ctx.arc(p.x, p.y - s * 0.12, s * 0.21, 0, Math.PI * 2)
        ctx.fill()
        ctx.beginPath()
        ctx.arc(p.x + s * 0.26, p.y - s * 0.06, s * 0.15, 0, Math.PI * 2)
        ctx.fill()
        ctx.beginPath()
        ctx.arc(p.x + s * 0.1, p.y - s * 0.16, s * 0.12, 0, Math.PI * 2)
        ctx.fill()
      } else if (p.kind === 'fogbank') {
        const r = p.size / 2
        const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r)
        const col = dark ? '226,232,255' : '255,255,255'
        g.addColorStop(0, `rgba(${col},${p.alpha})`)
        g.addColorStop(1, `rgba(${col},0)`)
        ctx.fillStyle = g
        ctx.beginPath()
        ctx.ellipse(p.x, p.y, r, r * 0.42, 0, 0, Math.PI * 2)
        ctx.fill()
      } else if (p.kind === 'mote') {
        ctx.beginPath()
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2)
        ctx.fillStyle = p.style
        ctx.fill()
      } else if (p.kind === 'leaf') {
        ctx.save()
        ctx.translate(p.x + swayX, p.y)
        ctx.rotate(p.rot)
        ctx.fillStyle = p.style
        ctx.beginPath()
        ctx.ellipse(0, 0, p.size, p.size * 0.55, 0, 0, Math.PI * 2)
        ctx.fill()
        ctx.restore()
      } else if (p.kind === 'petal') {
        ctx.save()
        ctx.translate(p.x + swayX, p.y)
        ctx.rotate(p.rot)
        ctx.fillStyle = p.style
        ctx.beginPath()
        ctx.ellipse(0, 0, p.size, p.size * 0.6, 0, 0, Math.PI * 2)
        ctx.fill()
        ctx.restore()
      } else if (p.kind === 'streak') {
        ctx.beginPath()
        ctx.moveTo(p.x, p.y)
        ctx.lineTo(p.x + p.size, p.y + p.size * 0.04)
        ctx.strokeStyle = p.style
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
