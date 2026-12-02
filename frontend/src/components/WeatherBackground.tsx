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
import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { Season, WeatherKind, WeatherLocation, WeatherState } from '../weather'
import { getTimeOfDay, type TimeOfDay } from '../weather'
import './weather-motion.css'

export interface WeatherBackgroundProps {
  season: Season
  weather: WeatherState
}

/** Display weather for CSS/canvas: 'storm' is derived, never stored. */
export type WeatherDisplayKind = WeatherKind | 'storm' | 'season-only'

/**
 * Time of day for a location, with a debug override for verification:
 * `?tod=night|sunrise|day|sunset` forces the phase (and puts the
 * sun/moon at the matching point of its arc) so the sky can be
 * checked at every time of day without waiting for the clock. The
 * override is never set in normal use — the phase then comes from
 * getTimeOfDay (latitude + longitude + date).
 */
export function resolveTimeOfDay(location: WeatherLocation): TimeOfDay {
  const forced = new URLSearchParams(window.location.search).get('tod')
  if (forced === 'night' || forced === 'sunrise' || forced === 'day' || forced === 'sunset') {
    const base = getTimeOfDay(location.latitude, location.longitude)
    return {
      ...base,
      phase: forced,
      sunProgress:
        forced === 'day' ? 0.5 : forced === 'sunrise' ? 0.02 : forced === 'sunset' ? 0.98 : null,
      moonProgress: forced === 'night' ? 0.5 : null,
    }
  }
  return getTimeOfDay(location.latitude, location.longitude)
}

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
  /** Darker vein/stem color for leaves and petals ('' when the kind
   * has none) — precomputed at spawn so the loop allocates nothing. */
  vein: string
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
 * (preserveAspectRatio xMidYMax slice).
 *
 * REALISM (user, 2026-12-02): the scene must look natural and
 * lifelike, not stylised/cartoonish. So the broadleaf canopy is NOT
 * one smooth blob — it is a CLUSTER of overlapping bumpy foliage
 * masses (back / main / light / accent layers) with an irregular,
 * asymmetric silhouette, visible branch strokes, bare twig tips
 * poking out of the silhouette edge, a radial light/shade overlay
 * (sunlit top-left, shadowed bottom-right) and a soft ground shadow.
 * The pine is a real evergreen: a dark conical underlay (so it reads
 * as one continuous tree, not a stack of cakes) with asymmetric,
 * slightly rotated tiers and twig tips — and it STAYS green in every
 * season (only the broadleaf / shrub follow the seasonal colour),
 * with snow resting on its tiers in winter. Colours are muted and
 * natural (burnt orange / ochre / deep red in autumn), not flat
 * saturated fills. */

// Foliage blob centred at (0,0): bumpy, irregular, ~78w x 62h. The
// broadleaf canopy is a cluster of these, placed by the layouts
// below — the cluster, not a single blob, is what makes the
// silhouette read as a real tree.
const FOLIAGE_BLOB_D =
  'M -38,-8 C -44,-18 -38,-30 -27,-31 C -30,-42 -17,-49 -6,-43 ' +
  'C -1,-54 14,-52 18,-42 C 30,-45 39,-35 33,-25 C 41,-17 35,-5 ' +
  '25,-6 C 27,5 15,11 5,7 C -3,14 -17,12 -21,4 C -31,6 -40,0 -38,-8 Z'
// Cluster layouts: [x, y, scale] per foliage blob, tree-local.
const BROADLEAF_BACK: Array<[number, number, number]> = [
  [-38, -72, 0.95], [5, -95, 1.05], [38, -68, 0.9], [-8, -56, 0.85],
]
const BROADLEAF_MAIN: Array<[number, number, number]> = [
  [-32, -80, 1.0], [8, -92, 1.1], [36, -72, 0.95], [-4, -62, 0.9],
  [-52, -60, 0.6], [52, -58, 0.55], [-16, -100, 0.7],
]
const BROADLEAF_LIGHT: Array<[number, number, number]> = [
  [-18, -104, 0.72], [12, -110, 0.66], [-36, -90, 0.58],
]
const BROADLEAF_ACCENT: Array<[number, number, number]> = [
  [22, -88, 0.55], [-44, -78, 0.5],
]
// Foliage speckles (round 8 realism): tiny dots that break up the
// flat fill so the canopy reads as textured foliage, not one flat
// blob. Dark speckles = shadowed leaf clusters, light speckles =
// sunlit leaf tips. They inherit the variant fill and get darkened /
// lightened by the canopy-back / canopy-light brightness filters,
// so they stay in-season automatically. Positions sit inside the
// canopy silhouette (x -50..45, y -118..-65).
const BROADLEAF_SPECKLE_DARK: Array<[number, number, number]> = [
  [-40, -95, 3], [-10, -110, 2.5], [20, -100, 3], [40, -80, 2.5],
  [-25, -70, 3], [5, -75, 2.5], [-50, -70, 2], [30, -115, 2],
]
const BROADLEAF_SPECKLE_LIGHT: Array<[number, number, number]> = [
  [-30, -105, 2.5], [0, -118, 2], [25, -92, 2.5], [-15, -85, 2],
  [45, -68, 2], [-45, -82, 2], [10, -65, 2.5],
]
const BROADLEAF_BRANCHES = [
  'M 0,-60 Q -16,-84 -34,-100',
  'M 0,-60 Q 3,-90 10,-114',
  'M 0,-60 Q 18,-82 34,-96',
  'M 0,-60 Q -8,-78 -20,-86',
  'M 0,-60 Q 10,-74 22,-80',
]
// Bare twig tips poking out of the silhouette edge (autumn trees
// show their twigs); drawn last so they read against the sky.
const BROADLEAF_TWIGS = [
  'M -28,-122 Q -34,-134 -42,-142',
  'M 8,-126 Q 6,-138 2,-148',
  'M 30,-112 Q 38,-124 46,-130',
  'M -52,-84 Q -62,-90 -70,-92',
  'M 52,-76 Q 62,-82 68,-88',
]
const PINE_TIER_D =
  'M -46,-8 C -52,-18 -42,-28 -30,-27 C -32,-37 -18,-43 0,-40 ' +
  'C 8,-48 24,-46 27,-36 C 39,-38 49,-28 45,-18 C 53,-12 45,-3 33,-5 ' +
  'C 25,1 11,-1 0,-3 C -12,1 -25,0 -33,-4 C -43,-2 -48,-3 -46,-8 Z'
// Pine tiers: [x, y, scale, rotateDeg] — asymmetric, slightly
// rotated, so the cone is never perfectly uniform.
const PINE_BACK: Array<[number, number, number, number]> = [
  [-4, 0, 1.18, -2], [5, -44, 0.98, 2], [-3, -82, 0.72, -3], [2, -106, 0.44, 2],
]
const PINE_MAIN: Array<[number, number, number, number]> = [
  [0, 0, 1.12, 1], [-2, -46, 0.92, -2], [2, -84, 0.68, 1], [0, -108, 0.4, 0],
]
const PINE_LIGHT: Array<[number, number, number, number]> = [
  [-6, -18, 0.6, -2], [6, -64, 0.5, 2], [-2, -98, 0.38, 0],
]
const PINE_TWIGS = [
  'M -48,-10 Q -56,-14 -62,-20',
  'M 48,-8 Q 56,-12 62,-18',
  'M -38,-52 Q -46,-56 -52,-62',
  'M 40,-50 Q 48,-54 54,-60',
  'M 0,-128 Q -2,-136 -6,-142',
]

function Cluster({ blobs, className }: { blobs: Array<[number, number, number]>; className?: string }) {
  return (
    <g className={className ? `${className} foliage-cluster` : 'foliage-cluster'}>
      {blobs.map(([x, y, s], i) => (
        <path key={i} d={FOLIAGE_BLOB_D} transform={`translate(${x} ${y}) scale(${s})`} />
      ))}
    </g>
  )
}

function Tree({ x, y, s, variant }: { x: number; y: number; s: number; variant: 'a' | 'b' | 'c' }) {
  const accent = variant === 'a' ? 'tree-accent-a' : variant === 'b' ? 'tree-accent-b' : 'tree-accent-c'
  // The round shrub (c) reuses the broadleaf cluster, squashed
  // vertically and widened, so it reads as a low wide shrub.
  const cluster = (inner: ReactNode) =>
    variant === 'c' ? <g transform="translate(0 -6) scale(1.1 0.72)">{inner}</g> : <>{inner}</>
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`} aria-hidden="true">
      {/* WHOLE-TREE SWAY (round 7): the trunk + canopy ride in one
          .tree-sway group (weather-motion.css) so the WHOLE tree —
          not just the canopy — shifts side to side. The canopy-only
          sway (rounds 4–6) was invisible on the dashboard: the
          canopy is ~90% hidden behind the glass widgets (which blur
          it to a uniform wash), the visible sliver sits next to the
          rotation pivot where rotation moves ~nothing, and its edges
          sit at widget boundaries (static). The trunk is a sharp,
          dark, high-contrast vertical — when the whole tree shifts,
          the trunk moves with it, and that movement is unmistakable
          even where the canopy is only a wash. The ground shadow
          rides inside the sway group so the trunk never slides off
          it. The canopy keeps its own lean on top (so the total
          canopy travel is whole-tree ±28 plus canopy ±26).
          ROUND 8 — TRUNK VISIBILITY: the sway moves, but the trunks
          were still behind the widgets. The front-row trees are now
          repositioned (see Scene) so their trunks + lower canopies
          sit in the clear bottom band below the widget grid instead
          of behind it, and the trunks are THICKER (wider path, so
          the vertical reads unmistakably even at a glance). */}
      <g className={`tree-sway tree-sway-${variant}`}>
        {/* Soft ground shadow so the tree sits on the ground. */}
        <ellipse cx={0} cy={1} rx={26} ry={5} fill="#000000" opacity={0.16} />
        {variant === 'b' ? (
          <>
            <path className="tree-trunk" d="M -8,2 L -6,-20 L -3,-30 L 3,-30 L 6,-20 L 8,2 Q 0,7 -8,2 Z" />
            <g className="tree-canopy tree-canopy-b">
            {/* Dark conical underlay: fills the gaps between tiers
                so the pine reads as one continuous tree. */}
            <path
              d="M -56,2 Q -34,-62 -14,-118 Q -6,-142 0,-150 Q 6,-142 14,-118 Q 34,-62 56,2 Q 0,10 -56,2 Z"
              fill="#14532d"
            />
            <g className="canopy-back" opacity={0.9}>
              {PINE_BACK.map(([tx, ty, ts, r], i) => (
                <path key={i} d={PINE_TIER_D} transform={`translate(${tx} ${ty}) scale(${ts}) rotate(${r})`} />
              ))}
            </g>
            <g className="canopy-main">
              {PINE_MAIN.map(([tx, ty, ts, r], i) => (
                <path key={i} d={PINE_TIER_D} transform={`translate(${tx} ${ty}) scale(${ts}) rotate(${r})`} />
              ))}
            </g>
            <g className="canopy-light" opacity={0.9}>
              {PINE_LIGHT.map(([tx, ty, ts, r], i) => (
                <path key={i} d={PINE_TIER_D} transform={`translate(${tx} ${ty}) scale(${ts}) rotate(${r})`} />
              ))}
            </g>
            <path d={PINE_TIER_D} transform="translate(0 -52) scale(1.15)" fill="url(#canopyShade)" opacity={0.6} />
            <g className="tree-snow" fill="#ffffff">
              <ellipse cx={0} cy={-4} rx={30} ry={6} />
              <ellipse cx={0} cy={-47} rx={23} ry={5} />
              <ellipse cx={0} cy={-84} rx={16} ry={4.5} />
              <ellipse cx={0} cy={-107} rx={10} ry={3.5} />
            </g>
            <g stroke="#14532d" strokeWidth={1.6} fill="none" strokeLinecap="round">
              {PINE_TWIGS.map((d, i) => (
                <path key={i} d={d} />
              ))}
            </g>
          </g>
        </>
      ) : (
        <>
          <path className="tree-trunk" d="M -12,2 Q -10,-28 -6,-52 L -2,-68 L 2,-52 L 6,-68 L 10,-50 L 13,2 Q 0,8 -12,2 Z" />
          {/* The canopy group sways (weather-motion.css, transform
              only); the seasonal dressing lives INSIDE it so snow /
              fruit / blossom move with the canopy instead of
              detaching from it. */}
          <g className={`tree-canopy tree-canopy-${variant}`}>
            {cluster(
              <>
                <Cluster blobs={BROADLEAF_BACK} className="canopy-back" />
                <g className="tree-branch">
                  {BROADLEAF_BRANCHES.map((d, i) => (
                    <path key={i} d={d} />
                  ))}
                </g>
                <Cluster blobs={BROADLEAF_MAIN} className="canopy-main" />
                <Cluster blobs={BROADLEAF_ACCENT} className={accent} />
                <Cluster blobs={BROADLEAF_LIGHT} className="canopy-light" />
                {/* Foliage speckles: texture on top of the flat fill. */}
                <g className="canopy-back">
                  {BROADLEAF_SPECKLE_DARK.map(([cx, cy, r], i) => (
                    <circle key={i} cx={cx} cy={cy} r={r} />
                  ))}
                </g>
                <g className="canopy-light">
                  {BROADLEAF_SPECKLE_LIGHT.map(([cx, cy, r], i) => (
                    <circle key={i} cx={cx} cy={cy} r={r} />
                  ))}
                </g>
                <path d={FOLIAGE_BLOB_D} transform="translate(0 -82) scale(1.45)" fill="url(#canopyShade)" opacity={0.7} />
                <g className="tree-snow" fill="#ffffff">
                  <ellipse cx={-25} cy={-120} rx={22} ry={8} />
                  <ellipse cx={10} cy={-128} rx={24} ry={9} />
                  <ellipse cx={32} cy={-114} rx={18} ry={7} />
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
                <g stroke="#3d2712" strokeWidth={1.8} fill="none" strokeLinecap="round">
                  {BROADLEAF_TWIGS.map((d, i) => (
                    <path key={i} d={d} />
                  ))}
                </g>
              </>,
            )}
          </g>
        </>
        )}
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
      <defs>
        {/* Mountain gradients (one per season per ridge): the far
            ridge is paler/hazier at the top (atmospheric perspective),
            the near ridge deeper. The per-season fill rules in
            styles.css pick which gradient each ridge uses.
            REALISM (round 7): the far ridge is MUCH paler now (real
            haze — distant mountains read almost sky-coloured) and
            the near ridge has real top-to-bottom contrast, so the
            range reads as mountains with depth, not two flat tan
            triangles. The old far/near autumn stops were so close
            in hue that the ridges merged into one flat shape. */}
        <linearGradient id="mountainFar-spring" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#cfe3c8" />
          <stop offset="1" stopColor="#b5d0ae" />
        </linearGradient>
        <linearGradient id="mountainNear-spring" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#7ba878" />
          <stop offset="1" stopColor="#5f915c" />
        </linearGradient>
        <linearGradient id="mountainFar-summer" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#c2dcae" />
          <stop offset="1" stopColor="#a9c795" />
        </linearGradient>
        <linearGradient id="mountainNear-summer" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#639754" />
          <stop offset="1" stopColor="#4a7d40" />
        </linearGradient>
        <linearGradient id="mountainFar-autumn" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#f4d9ae" />
          <stop offset="1" stopColor="#e2b57e" />
        </linearGradient>
        <linearGradient id="mountainNear-autumn" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#a96f33" />
          <stop offset="1" stopColor="#86571f" />
        </linearGradient>
        <linearGradient id="mountainFar-winter" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#e6eef8" />
          <stop offset="1" stopColor="#d2deec" />
        </linearGradient>
        <linearGradient id="mountainNear-winter" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#93a8c2" />
          <stop offset="1" stopColor="#7c90ab" />
        </linearGradient>
        {/* Cloud: bright top, soft grey base — a real cloud is
            brightest on top and slightly grey underneath. */}
        <radialGradient id="cloudGrad" cx="0.5" cy="0.35" r="0.75">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="0.7" stopColor="#fdfdfd" />
          <stop offset="1" stopColor="#e3e7ee" />
        </radialGradient>
        {/* Canopy light/shade: sunlit top-left, shadowed bottom-right
            — the overlay that makes a flat fill read as lit foliage. */}
        <radialGradient id="canopyShade" cx="0.32" cy="0.18" r="0.95">
          <stop offset="0" stopColor="#ffffff" stopOpacity="0.38" />
          <stop offset="0.4" stopColor="#ffffff" stopOpacity="0.05" />
          <stop offset="0.72" stopColor="#000000" stopOpacity="0.1" />
          <stop offset="1" stopColor="#000000" stopOpacity="0.34" />
        </radialGradient>
      </defs>
      {/* Layered mountain ridges behind everything (user, 2026-12-02):
          a farther, lighter ridge and a nearer, deeper one for
          atmospheric depth; the far ridge drifts almost imperceptibly
          (weather-motion.css). Snow-capped peaks in winter only
          (.mountain-snow, weather-motion.css). The ridges extend past
          both edges (-20/1460) so the slow drift never opens a gap.
          Colors per season live in weather-motion.css.
          REALISM (round 8): the ridges are JAGGED mountain skylines
          now — many narrow, varied peaks (every ~50-90 units) instead
          of a few wide flat triangles — so the range reads as real
          mountains, not cardboard cutouts. The snow caps sit on the
          four tallest far-ridge peaks and the four tallest near-ridge
          peaks (updated to match these paths). */}
      <path
        className="mountain-far"
        d="M -20,208 L 60,160 L 110,175 L 170,130 L 220,95 L 270,150 L 320,125 L 370,160 L 420,175 L 470,120 L 520,82 L 570,140 L 620,150 L 670,115 L 720,145 L 770,168 L 820,105 L 860,68 L 910,130 L 960,140 L 1010,102 L 1060,140 L 1110,162 L 1160,115 L 1200,88 L 1250,130 L 1300,142 L 1350,108 L 1400,130 L 1460,150 L 1460,300 L -20,300 Z"
      />
      <path
        className="mountain-near"
        d="M -20,218 L 40,190 L 90,165 L 140,182 L 190,145 L 240,168 L 290,122 L 340,155 L 390,172 L 440,145 L 490,140 L 540,165 L 590,188 L 640,150 L 690,128 L 740,155 L 790,172 L 840,140 L 890,135 L 940,160 L 990,175 L 1040,145 L 1090,138 L 1140,132 L 1190,158 L 1240,172 L 1290,148 L 1340,142 L 1390,162 L 1440,168 L 1460,175 L 1460,300 L -20,300 Z"
      />
      <g className="mountain-snow" fill="#ffffff">
        <path d="M 186,121 L 220,95 L 254,121 L 237,111 L 225,117 L 216,111 L 201,118 Z" />
        <path d="M 486,108 L 520,82 L 554,108 L 537,97 L 525,102 L 514,96 L 501,105 Z" />
        <path d="M 826,95 L 860,68 L 894,95 L 877,83 L 865,89 L 853,82 L 840,91 Z" />
        <path d="M 1166,111 L 1200,88 L 1234,111 L 1217,101 L 1205,107 L 1193,100 L 1181,108 Z" />
        <path d="M 258,142 L 290,122 L 322,142 L 306,132 L 296,137 L 285,131 L 274,137 Z" />
        <path d="M 658,148 L 690,128 L 722,148 L 706,138 L 696,143 L 685,137 L 673,143 Z" />
        <path d="M 860,155 L 890,135 L 920,155 L 905,147 L 895,152 L 884,146 L 873,152 Z" />
        <path d="M 1110,152 L 1140,132 L 1170,152 L 1155,142 L 1145,147 L 1134,141 L 1123,147 Z" />
      </g>
      {/* Soft sky clouds drifting slowly across the scene (weather-
          motion.css, transform only). Each cloud is a cluster of
          overlapping lobes with a flat-ish base and a soft gradient —
          a real puffy cloud, not a flat ellipse. The ellipses carry
          absolute coordinates; the CSS animation only translates the
          group, so the drift never fights a transform attribute.
          Decorative sky band above the hills; they never sit over
          content. */}
      <g className="scene-cloud scene-cloud-1" fill="url(#cloudGrad)">
        <ellipse cx={300} cy={66} rx={66} ry={19} />
        <ellipse cx={256} cy={74} rx={42} ry={14} />
        <ellipse cx={348} cy={73} rx={46} ry={15} />
        <ellipse cx={306} cy={50} rx={40} ry={14} />
        <ellipse cx={278} cy={58} rx={26} ry={11} />
        <ellipse cx={330} cy={56} rx={28} ry={12} />
        <ellipse cx={300} cy={78} rx={70} ry={10} />
      </g>
      <g className="scene-cloud scene-cloud-2" fill="url(#cloudGrad)">
        <ellipse cx={900} cy={42} rx={54} ry={15} />
        <ellipse cx={864} cy={50} rx={34} ry={11} />
        <ellipse cx={938} cy={49} rx={36} ry={12} />
        <ellipse cx={900} cy={30} rx={32} ry={11} />
        <ellipse cx={900} cy={56} rx={56} ry={8} />
      </g>
      <g className="scene-cloud scene-cloud-3" fill="url(#cloudGrad)">
        <ellipse cx={1250} cy={100} rx={82} ry={21} />
        <ellipse cx={1196} cy={111} rx={50} ry={16} />
        <ellipse cx={1308} cy={110} rx={52} ry={17} />
        <ellipse cx={1250} cy={82} rx={46} ry={15} />
        <ellipse cx={1218} cy={92} rx={30} ry={12} />
        <ellipse cx={1284} cy={90} rx={32} ry={13} />
        <ellipse cx={1250} cy={116} rx={84} ry={11} />
      </g>
      {/* Rolling hills: back row first, front row over it. */}
      <path className="ground-back" d="M0,215 Q360,155 720,208 T1440,198 V300 H0 Z" />
      <path className="ground-front" d="M0,252 Q400,212 800,246 T1440,242 V300 H0 Z" />
      {/* Hill crest lines (round 7 realism): a soft darker edge
          along each hill's top so the rolling ground reads as
          layered hills with depth, not two flat colour bands. */}
      <path d="M0,215 Q360,155 720,208 T1440,198" fill="none" stroke="rgba(90,50,10,0.28)" strokeWidth={2} strokeLinecap="round" />
      <path d="M0,252 Q400,212 800,246 T1440,242" fill="none" stroke="rgba(70,40,8,0.32)" strokeWidth={2.5} strokeLinecap="round" />
      {/* Fallen leaves scattered on the ground (autumn only, via CSS)
          — the ground reads as a real autumn floor, not a flat band. */}
      <g className="ground-leaves" fill="#c2701a" opacity={0.7}>
        <ellipse cx={120} cy={288} rx={3} ry={1.6} />
        <ellipse cx={260} cy={292} rx={2.6} ry={1.4} />
        <ellipse cx={420} cy={286} rx={3} ry={1.6} />
        <ellipse cx={560} cy={294} rx={2.4} ry={1.3} />
        <ellipse cx={700} cy={290} rx={3} ry={1.6} />
        <ellipse cx={860} cy={293} rx={2.6} ry={1.4} />
        <ellipse cx={1020} cy={288} rx={3} ry={1.6} />
        <ellipse cx={1180} cy={294} rx={2.4} ry={1.3} />
        <ellipse cx={1340} cy={290} rx={3} ry={1.6} />
        <ellipse cx={60} cy={294} rx={2.4} ry={1.3} />
      </g>
      <g className="ground-leaves" fill="#a52a1e" opacity={0.6}>
        <ellipse cx={200} cy={293} rx={2.6} ry={1.4} />
        <ellipse cx={500} cy={289} rx={2.4} ry={1.3} />
        <ellipse cx={780} cy={294} rx={2.6} ry={1.4} />
        <ellipse cx={1100} cy={290} rx={2.4} ry={1.3} />
        <ellipse cx={1400} cy={293} rx={2.6} ry={1.4} />
      </g>
      {/* Back row of trees (smaller, higher on the hill) — mixed
          shapes: pine, broadleaf, round shrub, pine, broadleaf. */}
      <Tree x={180} y={212} s={0.62} variant="b" />
      <Tree x={430} y={205} s={0.55} variant="a" />
      <Tree x={760} y={210} s={0.6} variant="c" />
      <Tree x={1060} y={204} s={0.55} variant="b" />
      <Tree x={1300} y={212} s={0.62} variant="a" />
      {/* Front row of trees — ROUND 8 REPOSITIONING: the trunks +
          lower canopies must sit in the CLEAR bottom band below the
          widget grid, not behind it. Measured on the deployed demo
          (1919x1000, default layout): the widget grid's row 1 ends
          at y~914 and row 2 leaves its two left cells EMPTY, so the
          band y~914-1000 is clear for x~20-812 (SVG x~15-609) while
          the right side only has a 16px inter-row gap. So the front
          row is a treeline clustered in SVG x~70-530 (the clear
          band), with trunk bases at y~296-297 (the very bottom of
          the scene) so the trunk + lower canopy — the part that
          sways visibly — is in the clear band. The back row (above)
          keeps the full-width spread for depth. At 1280px the grid
          is 2 columns and row 2 covers the bottom, so these trees
          read through the widget glass there (thicker trunks +
          saturated canopy help); the 1919px bottom band is where
          they are fully, sharply visible. */}
      <Tree x={70} y={296} s={1.0} variant="a" />
      <Tree x={185} y={297} s={0.9} variant="b" />
      <Tree x={300} y={296} s={1.1} variant="c" />
      <Tree x={415} y={297} s={0.95} variant="a" />
      <Tree x={530} y={296} s={1.05} variant="b" />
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

  // DAY & NIGHT (user, 2026-12-02): the sky follows the actual time
  // of day at the admin's city — recomputed every minute (the phase
  // only changes at dawn/dusk boundaries, so a 60s tick is plenty)
  // and published on <html> as data-timeofday for the sky-wash CSS
  // (styles.css `html[data-timeofday=...] .app-bg`). The canvas loop
  // reads the same value from todRef, so the sun/moon/stars always
  // match the sky colour.
  const [tod, setTod] = useState<TimeOfDay>(() => resolveTimeOfDay(weather.location))
  const todRef = useRef(tod)
  todRef.current = tod
  useEffect(() => {
    const tick = () => setTod(resolveTimeOfDay(weather.location))
    tick()
    const id = window.setInterval(tick, 60_000)
    return () => window.clearInterval(id)
  }, [weather.location])
  useEffect(() => {
    document.documentElement.dataset.timeofday = tod.phase
    return () => {
      delete document.documentElement.dataset.timeofday
    }
  }, [tod.phase])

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
    // Night stars: fixed positions in the sky band (top half of the
    // viewport), rebuilt on resize so they always cover the sky.
    // Each star twinkles on its own slow cycle (drawn in step()).
    let stars: Array<{ x: number; y: number; r: number; phase: number; speed: number }> = []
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
      stars = Array.from({ length: 90 }, () => ({
        x: rand(0, 1),
        y: rand(0.02, 0.48),
        r: rand(0.6, 1.7),
        phase: rand(0, Math.PI * 2),
        speed: rand(0.4, 1.2),
      }))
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
        vein: '',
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
          // DRIFT SPEED (round 6): 38–58 px/s (was 18–32). The live
          // check found the clouds pixel-identical 23s apart — the
          // frame loop's dt cap (0.05s) throttles motion to ~1/4
          // real-time in the low-FPS cloud browser, so 18–32 px/s
          // only moved the clouds ~5–7 px/s there. 38–58 px/s makes
          // the drift unmistakable in a 10s window at any frame
          // rate, while still reading as a slow, gentle drift
          // (the clouds are 260–420px wide, so 38–58 px/s is a
          // small fraction of a cloud-width per second).
          base.size = rand(260, 420)
          base.y = rand(0, height * 0.38)
          base.vx = rand(38, 58) * (wind.x >= 0 ? 1 : -1) + wind.x * 0.25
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
          // Big, dense, clearly falling: large saturated leaves (10–17px,
          // ~2x the old 5–9px) so the autumn leaf-fall reads across the
          // viewport instead of a few specks. Count is raised in build()
          // (~400 on desktop, ~10x the visible leaves the old budget
          // produced) so the weather is FELT, not faint.
          // FALLEN LEAF 🍂 (user, 2026-12-02): a lobed maple-like leaf
          // (drawn in draw()), in orange / amber / red / gold / brown
          // — the brown variant is darker (lightness 30–42) like a
          // real fallen leaf — and every leaf gets its own lightness
          // so the shower has natural colour variation instead of
          // one flat orange.
          base.size = rand(10, 17)
          base.vy = rand(30, 60)
          base.vx = wind.x * 0.5
          base.alpha = rand(0.75, 1)
          {
            const palette: Array<[number, number, number]> = [
              [14, 36, 56], // orange
              [28, 36, 56], // amber
              [0, 36, 54], // red
              [38, 38, 56], // gold
              [24, 30, 42], // brown
            ]
            const [hue, lo, hi] = palette[Math.floor(rand(0, palette.length))]
            base.hue = hue
            const light = rand(lo, hi)
            base.style = `hsla(${base.hue}, 85%, ${light.toFixed(0)}%, ${base.alpha.toFixed(2)})`
            base.vein = `hsla(${base.hue}, 75%, ${Math.max(16, light - 20).toFixed(0)}%, ${(base.alpha * 0.85).toFixed(2)})`
          }
          break
        case 'petal':
          // REALISM (user, 2026-12-02): a real petal — rounded blade
          // with a centre fold — not a flat oval. Vein is a deeper
          // pink fold line (drawn in draw()).
          base.size = rand(7, 12)
          base.vy = rand(20, 42)
          base.vx = wind.x * 0.4
          base.alpha = rand(0.7, 0.95)
          base.style = `rgba(249,168,212,${base.alpha.toFixed(2)})`
          base.vein = `rgba(219,120,175,${(base.alpha * 0.8).toFixed(2)})`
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
        // ordinary clouds are white (cool white in dark theme) —
        // and at NIGHT they are dark slate, lit only by moonlight,
        // so the night sky reads dark instead of being washed out
        // by bright white clouds.
        const isNight = todRef.current.phase === 'night'
        const col = isNight ? '51,65,85' : storm ? '71,85,105' : dark ? '226,232,255' : '255,255,255'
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
        // Night fog is dark slate like the night clouds.
        const col = todRef.current.phase === 'night' ? '51,65,85' : dark ? '226,232,255' : '255,255,255'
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
        // FALLEN LEAF 🍂 (user, 2026-12-02): a LOBED leaf like the
        // 🍂 emoji — a maple-like blade with a pointed terminal lobe,
        // two lateral lobe pairs and small basal lobes, deep sinuses
        // between them, NOT a smooth oval outline. Palmate veins
        // radiate from the petiole base to every lobe tip (as on a
        // real maple leaf), and a short stem trails from the base.
        // The outline is drawn from an ordered vertex list with
        // quadratic segments bowed slightly outward, so every lobe
        // tip stays sharp and every sinus stays indented — the
        // silhouette reads as 🍂 even at 10–17px.
        ctx.save()
        ctx.translate(p.x + swayX, p.y)
        ctx.rotate(p.rot)
        const ls = p.size
        // Vertices in ls units, clockwise from the terminal tip:
        // tip, sinus, lobe tip, sinus, lobe tip, sinus, basal tip,
        // base, then mirrored up the left side.
        const V: Array<[number, number]> = [
          [0, -1.0],
          [0.24, -0.58],
          [0.68, -0.4],
          [0.32, -0.06],
          [0.74, 0.26],
          [0.3, 0.46],
          [0.42, 0.66],
          [0, 0.88],
          [-0.42, 0.66],
          [-0.3, 0.46],
          [-0.74, 0.26],
          [-0.32, -0.06],
          [-0.68, -0.4],
          [-0.24, -0.58],
        ]
        ctx.beginPath()
        ctx.moveTo(V[0][0] * ls, V[0][1] * ls)
        for (let i = 1; i <= V.length; i++) {
          const p0 = V[i - 1]
          const p1 = V[i % V.length]
          // Control point: edge midpoint bowed slightly outward
          // (away from the central axis) so each lobe edge is
          // gently convex instead of a straight chord.
          const mx = (p0[0] + p1[0]) / 2
          const my = (p0[1] + p1[1]) / 2
          let nx = -(p1[1] - p0[1])
          let ny = p1[0] - p0[0]
          const nl = Math.hypot(nx, ny) || 1
          nx /= nl
          ny /= nl
          if (nx * (mx >= 0 ? 1 : -1) < 0) {
            nx = -nx
            ny = -ny
          }
          ctx.quadraticCurveTo((mx + nx * 0.07) * ls, (my + ny * 0.07) * ls, p1[0] * ls, p1[1] * ls)
        }
        ctx.closePath()
        ctx.fillStyle = p.style
        ctx.fill()
        // Palmate veins: from the petiole base to the terminal tip
        // and to every lobe tip, in the precomputed darker shade.
        ctx.strokeStyle = p.vein
        ctx.lineWidth = Math.max(0.8, ls * 0.07)
        ctx.beginPath()
        const bx = 0
        const by = 0.82 * ls
        ctx.moveTo(bx, by)
        ctx.lineTo(0, -0.94 * ls)
        for (const [tx, ty] of [[0.68, -0.4], [0.74, 0.26], [0.42, 0.66]] as Array<[number, number]>) {
          ctx.moveTo(bx, by)
          ctx.lineTo(tx * ls, ty * ls)
          ctx.moveTo(bx, by)
          ctx.lineTo(-tx * ls, ty * ls)
        }
        ctx.stroke()
        // Stem trailing from the base.
        ctx.lineWidth = Math.max(0.8, ls * 0.08)
        ctx.beginPath()
        ctx.moveTo(0, 0.86 * ls)
        ctx.lineTo(0.09 * ls, 1.28 * ls)
        ctx.stroke()
        ctx.restore()
      } else if (p.kind === 'petal') {
        // REAL PETAL (user, 2026-12-02): a rounded petal blade with
        // a centre fold line — not a flat oval.
        ctx.save()
        ctx.translate(p.x + swayX, p.y)
        ctx.rotate(p.rot)
        const ps = p.size
        ctx.beginPath()
        ctx.moveTo(0, ps)
        ctx.bezierCurveTo(-ps * 0.75, ps * 0.3, -ps * 0.7, -ps * 0.5, -ps * 0.25, -ps * 0.85)
        ctx.quadraticCurveTo(0, -ps * 1.05, ps * 0.25, -ps * 0.85)
        ctx.bezierCurveTo(ps * 0.7, -ps * 0.5, ps * 0.75, ps * 0.3, 0, ps)
        ctx.closePath()
        ctx.fillStyle = p.style
        ctx.fill()
        ctx.strokeStyle = p.vein
        ctx.lineWidth = Math.max(0.7, ps * 0.07)
        ctx.beginPath()
        ctx.moveTo(0, ps * 0.85)
        ctx.quadraticCurveTo(ps * 0.05, 0, 0, -ps * 0.8)
        ctx.stroke()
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
      // Frame step, capped so a backgrounded tab does not jump the
      // whole field on return. The cap is 0.08s (was 0.05s): at the
      // low frame rates of software-rendered browsers the 0.05s cap
      // throttled motion to ~1/4 real-time, which made the clouds
      // read as static in the live check. 0.08s keeps the jumps
      // small (rain at 980 px/s moves at most ~78px in one step)
      // while letting the motion stay close to real-time.
      const dt = Math.min(0.08, (now - last) / 1000 || 0.016)
      last = now
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, width, height)

      // DAY & NIGHT (user, 2026-12-02): the sky follows the ACTUAL
      // time of day at the admin's city (todRef — latitude +
      // longitude + date, weather.ts getTimeOfDay), NOT the UI theme.
      // Night: moon + twinkling stars, dark sky, NO sun. Day: sun
      // high, blue sky, NO moon. Sunrise: the sun sits LOW on the
      // horizon (east) with a warm orange/pink dawn glow. Sunset:
      // the sun sits LOW (west) with an orange/red dusk glow. The
      // disc hides under heavy weather (rain/snow/thunder/fog) and
      // shows softened through cloud; in season-only mode the kind
      // is 'clear', so the disc still follows the clock. REALISM:
      // the sun/moon are real discs with shading, not just a glow.
      //
      // DISC PLACEMENT (dashboard geometry): the dashboard's widget
      // grid covers most of the viewport, so a sun/moon riding a
      // tall arc would spend most of the day hidden behind the
      // glass. The disc therefore sits at fixed anchors in the two
      // bands that stay clear: HIGH in the top sky band by day and
      // at night (0.82w, 0.14h), LOW in the clear bottom strip
      // below the widgets at sunrise (east, 0.16w) and sunset
      // (west, 0.84w). The glow + stars paint BEFORE the particles
      // (atmospheric); the DISC itself paints AFTER the particle
      // loop below, so drifting clouds can never hide it — the user
      // must always see the moon at night and the sun by day.
      const tod = todRef.current
      const heavy =
        weather.kind === 'rain' || weather.kind === 'snow' || weather.kind === 'thunder' || weather.kind === 'fog'
      const dimmed = weather.kind === 'cloudy'
      const discAlpha = dimmed ? 0.55 : 1
      let disc: { kind: 'sun' | 'moon'; x: number; y: number; r: number; dawnDusk: boolean } | null = null
      if (!heavy) {
        if (tod.phase === 'night') {
          // Stars in the sky band (top half), each twinkling on its
          // own slow cycle; fewer and dimmer through cloud.
          const starBase = dimmed ? 0.3 : 0.85
          for (const s of stars) {
            const tw = 0.55 + 0.45 * Math.sin((now / 1000) * s.speed + s.phase)
            ctx.fillStyle = `rgba(226,232,255,${(starBase * tw).toFixed(3)})`
            ctx.beginPath()
            ctx.arc(s.x * width, s.y * height, s.r, 0, Math.PI * 2)
            ctx.fill()
          }
          // Moon high in the top sky band, with a cool glow.
          const gx = width * 0.82
          const gy = height * 0.14
          const moonR = Math.max(18, Math.min(30, width * 0.016))
          const mglow = ctx.createRadialGradient(gx, gy, 0, gx, gy, Math.max(width, height) * 0.4)
          mglow.addColorStop(0, `rgba(226,232,255,${(0.12 * discAlpha).toFixed(3)})`)
          mglow.addColorStop(1, 'rgba(226,232,255,0)')
          ctx.fillStyle = mglow
          ctx.fillRect(0, 0, width, height)
          const mhalo = ctx.createRadialGradient(gx, gy, moonR * 0.5, gx, gy, moonR * 3)
          mhalo.addColorStop(0, `rgba(226,232,255,${(0.28 * discAlpha).toFixed(3)})`)
          mhalo.addColorStop(1, 'rgba(226,232,255,0)')
          ctx.fillStyle = mhalo
          ctx.beginPath()
          ctx.arc(gx, gy, moonR * 3, 0, Math.PI * 2)
          ctx.fill()
          disc = { kind: 'moon', x: gx, y: gy, r: moonR, dawnDusk: false }
        } else {
          // Sun: high in the top sky band by day; LOW in the clear
          // bottom strip below the widgets at sunrise (east, left)
          // and sunset (west, right).
          const dawnDusk = tod.phase === 'sunrise' || tod.phase === 'sunset'
          const gx = tod.phase === 'sunrise' ? width * 0.16 : tod.phase === 'sunset' ? width * 0.84 : width * 0.82
          const gy = dawnDusk ? height - 48 : height * 0.14
          // Warm glow: yellow by day, orange at dawn, orange-red at dusk.
          const glowCol =
            tod.phase === 'sunrise' ? '251,146,60' : tod.phase === 'sunset' ? '249,115,22' : '253,224,71'
          const glow = ctx.createRadialGradient(gx, gy, 0, gx, gy, Math.max(width, height) * 0.55)
          glow.addColorStop(0, `rgba(${glowCol},${(0.22 * discAlpha).toFixed(3)})`)
          glow.addColorStop(1, `rgba(${glowCol},0)`)
          ctx.fillStyle = glow
          ctx.fillRect(0, 0, width, height)
          const sunR = Math.max(20, Math.min(36, width * 0.019))
          const halo = ctx.createRadialGradient(gx, gy, sunR * 0.4, gx, gy, sunR * 3.2)
          halo.addColorStop(0, `rgba(${glowCol},${(0.5 * discAlpha).toFixed(3)})`)
          halo.addColorStop(0.4, `rgba(${glowCol},${(0.18 * discAlpha).toFixed(3)})`)
          halo.addColorStop(1, `rgba(${glowCol},0)`)
          ctx.fillStyle = halo
          ctx.beginPath()
          ctx.arc(gx, gy, sunR * 3.2, 0, Math.PI * 2)
          ctx.fill()
          disc = { kind: 'sun', x: gx, y: gy, r: sunR, dawnDusk }
          // Slow light rays, by day only (not at dawn/dusk).
          if (!dawnDusk) {
            ctx.save()
            ctx.translate(gx, gy)
            ctx.rotate(Math.sin(now / 9000) * 0.12)
            ctx.fillStyle = `rgba(253,224,71,${(0.07 * discAlpha).toFixed(3)})`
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
        }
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
      // The celestial DISC paints after the particles, so drifting
      // clouds can never hide it (see the placement note above).
      if (disc) {
        if (disc.kind === 'moon') {
          const { x: gx, y: gy, r: moonR } = disc
          const mcore = ctx.createRadialGradient(gx - moonR * 0.3, gy - moonR * 0.3, 0, gx, gy, moonR)
          mcore.addColorStop(0, '#f8fafc')
          mcore.addColorStop(0.7, '#e2e8f0')
          mcore.addColorStop(1, '#cbd5e1')
          ctx.fillStyle = mcore
          ctx.globalAlpha = discAlpha
          ctx.beginPath()
          ctx.arc(gx, gy, moonR, 0, Math.PI * 2)
          ctx.fill()
          ctx.fillStyle = 'rgba(148,163,184,0.35)'
          const craters: Array<[number, number, number]> = [
            [-0.3, -0.15, 0.18], [0.25, 0.1, 0.14], [-0.05, 0.35, 0.12], [0.35, -0.3, 0.1],
          ]
          for (const [cx, cy, cr] of craters) {
            ctx.beginPath()
            ctx.arc(gx + cx * moonR, gy + cy * moonR, cr * moonR, 0, Math.PI * 2)
            ctx.fill()
          }
          ctx.globalAlpha = 1
        } else {
          const { x: gx, y: gy, r: sunR, dawnDusk } = disc
          const core = ctx.createRadialGradient(gx - sunR * 0.25, gy - sunR * 0.25, 0, gx, gy, sunR)
          if (dawnDusk) {
            core.addColorStop(0, '#fff7ed')
            core.addColorStop(0.6, '#fdba74')
            core.addColorStop(1, '#f97316')
          } else {
            core.addColorStop(0, '#fffde7')
            core.addColorStop(0.6, '#fef08a')
            core.addColorStop(1, '#fbbf24')
          }
          ctx.fillStyle = core
          ctx.globalAlpha = discAlpha
          ctx.beginPath()
          ctx.arc(gx, gy, sunR, 0, Math.PI * 2)
          ctx.fill()
          ctx.globalAlpha = 1
        }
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
        data-timeofday={tod.phase}
        aria-hidden="true"
      />
    </>
  )
}
