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
import type { AnimationParts } from '../animationPrefs'
import { ANIMATION_PARTS, DEFAULT_ANIMATION_PARTS, type AnimationPartId } from '../animationPrefs'
import { getTimeOfDay, type TimeOfDay } from '../weather'
import './weather-motion.css'

export interface WeatherBackgroundProps {
  season: Season
  weather: WeatherState
  /** Animation settings (user, 2026-12-04): per-part toggles passed
   * down from AppBackground (the single writer of the data-anim-*
   * contract). Optional — absent means every part ON, so existing
   * callers/tests that render only {season, weather} keep passing.
   * The scene agent owns the gating; this prop is the interface only. */
  animationParts?: AnimationParts
}

/** Display weather for CSS/canvas: 'storm' is derived, never stored. */
export type WeatherDisplayKind = WeatherKind | 'storm' | 'season-only'

/** Scene-side readers for the animation toggles (2026-12-04,
 * animation-settings round — the gating half of the data-anim-*
 * contract; the Settings side owns the writing half). AppBackground
 * is the single writer: it passes the full `animationParts` prop AND
 * publishes every part on <html> as `data-anim-<part>` = "1"/"0".
 * This component NEVER writes the attributes — it only reads them.
 *
 * Attribute spelling: AppBackground writes them with setAttribute
 * (`data-anim-loginOrbs`), which the parser lower-cases to
 * `data-anim-loginorbs`; the dashed form (`data-anim-login-orbs`)
 * is what a dataset write would produce. The reader accepts both,
 * so the gating holds whichever spelling the writer uses. */
export function readAnimationPartFromHtml(part: AnimationPartId): boolean | undefined {
  const el = document.documentElement
  const dashed = `data-anim-${part.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`
  const flat = `data-anim-${part.toLowerCase()}`
  const v = el.getAttribute(dashed) ?? el.getAttribute(flat)
  if (v === '0') return false
  if (v === '1') return true
  return undefined
}

/** Is this part enabled? The html attribute is the published toggle;
 * anything unpublished (or "1") is ON. Used by LoginPage, which has
 * no animationParts prop — it reads the same attribute the CSS
 * gating rules read. */
export function isAnimationPartEnabled(part: AnimationPartId): boolean {
  return readAnimationPartFromHtml(part) !== false
}

/** Resolve the effective parts: the prop (always a full record when
 * AppBackground passes it) wins; when the prop is absent — direct
 * renders, tests — the sibling-published html attributes are the
 * fallback; missing both = all ON. */
export function resolveAnimationParts(prop?: AnimationParts): AnimationParts {
  if (prop) return { ...prop }
  const out: AnimationParts = { ...DEFAULT_ANIMATION_PARTS }
  for (const id of ANIMATION_PARTS) {
    const fromHtml = readAnimationPartFromHtml(id)
    if (typeof fromHtml === 'boolean') out[id] = fromHtml
  }
  return out
}

function sameAnimationParts(a: AnimationParts, b: AnimationParts): boolean {
  return ANIMATION_PARTS.every((id) => a[id] === b[id])
}

/** Every element that carries a seasonal accent mark (styles.css
 * groups A/B/C + segmented + compact). The living-accent scheduler
 * enrolls exactly these hosts — the selector list must stay in sync
 * with the ::after rules in styles.css. */
export const ACCENT_HOSTS =
  '.btn-primary, .btn-ghost, .btn-danger, .service-status-row-btn, .summary-box, .layout-nav-link, .layout-nav-group-btn, .layout-bottomnav-link, .layout-topbar-btn, .layout-logout-btn, .glass-card.chart-card, .profile-trigger-card, .about-hero, .about-card, .theme-picker-inline, .modal-panel, .docs-section, .empty-state, [data-testid="service-remaining-block"], .modal-close, .layout-hamburger, .widget-collapse-btn, .segmented-btn, .btn-compact'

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

/** Round 11: heavy weather (rain/snow/thunder/fog) used to HIDE the
 * sun/moon/stars entirely — the live check found no moon, no sun, no
 * stars in any phase under live rain. The user's spec is
 * unconditional (night = moon + stars, day = sun, dawn/dusk = low
 * sun), so under heavy weather the disc shows DIMMED/SOFTENED
 * (veiled by cloud/rain) and the stars show fewer/dimmer — but
 * always visible. */
export function isHeavyWeatherKind(kind: WeatherKind): boolean {
  return kind === 'rain' || kind === 'snow' || kind === 'thunder' || kind === 'fog'
}

/** Celestial-disc opacity: full in clear skies, slightly softened
 * through cloud, dimmed (but clearly visible) under heavy weather.
 * ROUND 12 — 0.45 was too faint: the day sun read as a pale ghost
 * (almost no glow) and the low suns vanished against the tan ground.
 * 0.65 still reads as veiled by rain/cloud, but the disc is
 * unmistakable. */
export function getDiscAlpha(kind: WeatherKind): number {
  if (isHeavyWeatherKind(kind)) return 0.85
  if (kind === 'cloudy') return 0.95
  return 1
}

/** Night-star base brightness: full in clear skies, dimmed through
 * cloud, faint (but present) under heavy weather.
 * ROUND 12 — 0.3 under rain left only a handful of tiny faint dots,
 * no starfield. 0.55 keeps the stars readable through rain. */
export function getStarBaseAlpha(kind: WeatherKind): number {
  if (isHeavyWeatherKind(kind)) return 0.8
  if (kind === 'cloudy') return 0.85
  return 1
}

export interface LoginRect {
  left: number
  top: number
  right: number
  bottom: number
}

/** ROUND 15 — LOGIN DISC PLACEMENT (item 1): on the desktop login
 * page the sunset disc sat at (0.40w, 0.115h) = (768, 115) at
 * 1919x998 — INSIDE the login form card (x700–1040, y90–908), so
 * only a small arc peeked above the card's top edge. The dashboard
 * disc band is measured from the live DOM (topbar → first card),
 * but login has no topbar/cards to measure against — the layout
 * itself (hero + form + social panel + top controls) is the
 * obstacle. Given the disc's centre/radius, the viewport width and
 * the login rects, this returns a centre (and radius) that clears
 * every rect with an 8px margin: first the centre of the clear zone
 * to the RIGHT of the layout at the same height (desktop: the strip
 * x1040–1919 at y115 is empty sky, so the disc centres at x1479.5),
 * then the LEFT zone, then ABOVE the layout; if no full-radius spot fits (narrow
 * desktops where the layout nearly fills the width), it shrinks
 * the disc to r30 and puts it above the layout rather than hiding
 * it behind the card. The hit test is per-rect, not against the
 * union box — the union would wrongly claim the empty sky above
 * the hero (day/moon at 0.68w) is blocked. A disc that already
 * clears every rect is returned untouched — sunrise (0.17w) and
 * day/moon (0.68w) on desktop login, and every disc on portrait
 * login (where the stacked layout starts at y~460, well below the
 * disc band), keep their proven positions. */
export function placeDiscClearOfRect(
  gx: number,
  gy: number,
  r: number,
  width: number,
  rects: LoginRect[],
): { x: number; y: number; r: number } {
  if (rects.length === 0) return { x: gx, y: gy, r }
  const m = 8
  const hits = rects.some(
    (rc) => gx + r > rc.left - m && gx - r < rc.right + m && gy + r > rc.top - m && gy - r < rc.bottom + m,
  )
  if (!hits) return { x: gx, y: gy, r }
  // Blocking edges come ONLY from the rects that overlap the disc's
  // own band — the global union would wrongly count the top-controls
  // row (y16–54) as blocking the disc band (its top=16 makes "above
  // the layout" impossible) and the hero (y385+) as blocking the
  // disc's row (its right=1526 would push the disc to the far edge
  // although the whole strip x1040–1919 is empty sky at y115).
  const rowBlockers = rects.filter((rc) => gy + r > rc.top - m && gy - r < rc.bottom + m)
  const colBlockers = rects.filter((rc) => gx + r > rc.left - m && gx - r < rc.right + m)
  const right = Math.max(...rowBlockers.map((rc) => rc.right))
  const left = Math.min(...rowBlockers.map((rc) => rc.left))
  const top = Math.min(...colBlockers.map((rc) => rc.top))
  // Right zone, centred in the clear strip.
  const rx = (right + width) / 2
  if (rx - r >= right + m && rx + r <= width - 8) return { x: rx, y: gy, r }
  // Left zone, centred in the clear strip.
  const lx = left / 2
  if (lx - r >= 8 && lx + r <= left - m) return { x: lx, y: gy, r }
  // Above the layout.
  const ay = top - m - r
  if (ay - r >= 8) return { x: gx, y: ay, r }
  // No full-radius spot: shrink and go above rather than hide.
  const r2 = Math.min(r, 30)
  const ay2 = top - m - r2
  if (ay2 - r2 >= 8) return { x: gx, y: ay2, r: r2 }
  return { x: gx, y: gy, r }
}

/** Round 11 fix-up — how many canvas clouds spawn for a live weather
 * kind. Rain/snow/fog are OVERCAST skies: the user sees clouds, not
 * a bare gradient. Previously only 'cloudy' (7) and storm (4)
 * spawned any, so live rain showed NO clouds at all in the open sky
 * — the SVG scene clouds sit in the bottom strip, mostly behind the
 * widget cards, so they cannot carry the sky. Clear skies spawn
 * none; thunder gets only the storm bank (4); rain + storm wind
 * gets both (5 + 4). */
export function getCloudCount(kind: WeatherKind, storm: boolean): number {
  let n = 0
  if (kind === 'cloudy') n += 7
  if (kind === 'rain' || kind === 'snow' || kind === 'fog') n += 5
  if (storm) n += 4
  return n
}

/** Round 11 — JS-driven scene motion: the CSS animations on the SVG
 * trees/clouds run in Playwright (bounding rects move ±18–59px in
 * 10s) but the cloud browser's screenshots show pixel-identical
 * trees 10s apart, so the CSS animation does not reliably reach a
 * real browser's painted frames. The sway is therefore driven here,
 * from the same rAF loop that paints the canvas (which demonstrably
 * updates in every browser): each frame sets the transform attribute
 * on the sway/bend/canopy/cloud groups. Periods match the CSS
 * animations they replace (weather-motion.css), so the look is
 * unchanged — only the driver is. `swayValue` is the shared
 * oscillation: amplitude * sin(pi * (t + delay) / period), i.e. a
 * smooth alternate cycle of 2 * period, matching CSS
 * `ease-in-out infinite alternate`. */
export interface SwayParams {
  period: number
  delay: number
  amplitude: number
}
export function swayValue(p: SwayParams, tSeconds: number): number {
  return p.amplitude * Math.sin((Math.PI * (tSeconds + p.delay)) / p.period)
}
/** Per-variant motion params (a/b/c = the tree-sway-* variants).
 * ROUND 16 FOLLOW-UP — USER CORRECTION 2026-12-03 16:36: the old
 * model (whole-tree slide ±52px + canopy slide ±30px on its own
 * 5s sine + bend ±10°) made the trees drift off their planted
 * spot and the canopy slide off the trunk — exactly what the user
 * reported ("trunks separate from the leaves, trees change
 * position"). ROOT CAUSE: three independent transforms with
 * different periods/phases (sway 7s, bend 9s, canopy 5s) — the
 * canopy's ±30px slide and the trunk's ±52px slide go out of
 * phase, so their relative displacement reaches ~80px, far more
 * than the ~20-unit trunk-into-canopy overlap. NEW MODEL — ONE
 * motion only: the whole tree rotates about its trunk base
 * (bend), the canopy rides rigidly inside the bend group, and the
 * slide + independent canopy lean are REMOVED (amplitude 0).
 * The bend amplitude follows the LIVE wind speed — see
 * windBendAmplitudeDeg below (calm ±1.5° → ±7° at 40 km/h).
 * bend.amplitude here is the CALM base (1.5°); driveScene scales
 * it by the wind. Periods stay staggered per variant so trees
 * never move in lockstep. */
export const SWAY_PARAMS: Record<
  'a' | 'b' | 'c',
  { sway: SwayParams; bend: SwayParams; canopy: SwayParams }
> = {
  a: {
    sway: { period: 7, delay: 0, amplitude: 0 },
    bend: { period: 9, delay: 0, amplitude: 1.5 },
    canopy: { period: 5, delay: 0, amplitude: 0 },
  },
  b: {
    sway: { period: 8.5, delay: -3, amplitude: 0 },
    bend: { period: 10.5, delay: -4, amplitude: 1.5 },
    canopy: { period: 6, delay: -2, amplitude: 0 },
  },
  c: {
    sway: { period: 6, delay: -1, amplitude: 0 },
    bend: { period: 8, delay: -2, amplitude: 1.5 },
    canopy: { period: 4.2, delay: -1.5, amplitude: 0 },
  },
}
/** WIND-COUPLED BEND (round 16 follow-up): sway strength follows
 * the LIVE wind speed from the weather data the app already
 * fetches (Open-Meteo wind_speed_10m → weather.windSpeedKmh).
 * Calm air bends the tree only ±1.5° (gentle, barely
 * perceptible); a 40 km/h wind bends it ±7° — clearly more, but
 * still a real tree bending, never thrashing. Linear between,
 * clamped above 40 km/h. Rain + wind therefore sways the trees
 * more exactly when the wind is up; calm or dry weather stays
 * gentle. Pure function of wind speed — unit-tested below. */
export function windBendAmplitudeDeg(windSpeedKmh: number): number {
  const w = Math.max(0, windSpeedKmh || 0)
  return Math.min(7, 1.5 + (w / 40) * 5.5)
}
/** Gust quickening: the bend period shortens slightly as the wind
 * rises (1.0x calm → 1.3x at 40+ km/h) so strong wind reads as
 * gusts, not just a bigger slow swing. */
export function windSwaySpeedFactor(windSpeedKmh: number): number {
  const w = Math.max(0, windSpeedKmh || 0)
  return 1 + Math.min(1, w / 40) * 0.3
}
/** Canopy lag: the foliage flexes a little behind the trunk — a
 * fraction of the bend angle, evaluated 0.7s earlier in the cycle,
 * so the crown trails the trunk like real foliage. Rotation-only
 * about the trunk top (0,-60) and capped at ±1.5°, so it can never
 * slide the canopy off the trunk. */
export const CANOPY_LAG_FRACTION = 0.15
export const CANOPY_LAG_SECONDS = 0.7
export const CANOPY_LAG_MAX_DEG = 1.5
export const CLOUD_DRIFT: Array<{ period: number; delay: number; amplitude: number }> = [
  { period: 30, delay: 0, amplitude: 260 },
  { period: 42, delay: -12, amplitude: 260 },
  { period: 48, delay: -20, amplitude: 260 },
  { period: 55, delay: -30, amplitude: 260 },
]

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
  /** Cumulus lobe layout for clouds (offsets/radii in fractions of
   * size, generated once at spawn): a real cloud is an irregular
   * cluster of puffs of varied sizes, not five equal ellipses. */
  lobes?: Array<{ dx: number; dy: number; r: number }>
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

/** Soft puff sprite (round 17, group C): a radial-gradient disc with
 * a feathered edge, cached per colour. Clouds/fog drawn from solid
 * arcs read as rows of hard circles with visible seams; drawing the
 * same lobes from this soft sprite merges them into one puffy mass
 * with no seams — and drawImage is cheaper per frame than arcs plus
 * per-frame gradient allocations. The sprite is 128px; drawImage
 * scales (and stretches) it to the lobe size. Created lazily; jsdom
 * has no 2d context, so getPuffSprite returns null there and draw()
 * skips the puff. */
const puffSpriteCache = new Map<string, HTMLCanvasElement | null>()
function getPuffSprite(rgb: string): HTMLCanvasElement | null {
  if (puffSpriteCache.has(rgb)) return puffSpriteCache.get(rgb) ?? null
  let sprite: HTMLCanvasElement | null = null
  try {
    const c = document.createElement('canvas')
    c.width = 128
    c.height = 128
    const g = c.getContext('2d')
    if (g) {
      // ROUND 17 fix-up 3 — the first two gradients (feather over
      // the outer 40%, then 25%) left the clouds reading as a soft
      // pale haze, not cumulus: the bright-area fraction stayed
      // 6–20x below the old solid arcs (0.7–2.3% vs 14.6%) and
      // the viewed sky looked almost clear, even though the
      // clouds were drawn (canvas tiles showed near-white puffs).
      // The puff now stays dense to 88% of its radius and feathers
      // only in the outer 12% — a defined silhouette with a soft
      // rim, so overlapping puffs still merge (no hard-circle
      // seams) but the cloud reads as a cloud against the pale sky.
      // (Same sprite feeds the fogbank; its 0.08–0.16 alpha keeps
      // it subtle.)
      const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64)
      grad.addColorStop(0, `rgba(${rgb},0.95)`)
      grad.addColorStop(0.88, `rgba(${rgb},0.92)`)
      grad.addColorStop(1, `rgba(${rgb},0)`)
      g.fillStyle = grad
      g.fillRect(0, 0, 128, 128)
      sprite = c
    }
  } catch {
    sprite = null
  }
  puffSpriteCache.set(rgb, sprite)
  return sprite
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
// Second blob variant (round 11): a different bump pattern so the
// light layer's silhouette does not repeat the main layer's outline
// — a real canopy is not one shape stamped nine times.
const FOLIAGE_BLOB_D2 =
  'M -36,-6 C -42,-16 -36,-28 -25,-29 C -28,-40 -15,-47 -4,-41 ' +
  'C 1,-52 16,-50 20,-40 C 32,-43 41,-33 35,-23 C 43,-15 37,-3 ' +
  '27,-4 C 29,7 17,13 7,9 C -1,16 -15,14 -19,6 C -29,8 -38,2 -36,-6 Z'
// Cluster layouts: [x, y, scale, rotateDeg?, tone?] per foliage blob,
// tree-local. Rotations are deliberately varied (±8–28°) so the
// blobs never line up into a uniform balloon — a real canopy is an
// irregular, asymmetric mass of leaf clusters, not a row of equal
// bubbles. Two small satellite blobs per layer sit slightly apart
// from the main mass so the silhouette breaks up at the edges.
// TONE (round 13, user's maple reference): each blob carries its
// own tone (1 = deep red, 2 = orange, 3 = gold in autumn) so the
// canopy reads as LAYERED red/orange/gold foliage — not one flat
// fill. The tone fills live in styles.css (.canopy-tone-*).
const BROADLEAF_BACK: Array<[number, number, number, number?, number?]> = [
  [-38, -72, 0.95, -14, 1], [5, -95, 1.05, 10, 2], [38, -68, 0.9, 18, 3], [-8, -56, 0.85, -6, 2],
  [-58, -52, 0.5, -22, 1], [56, -48, 0.45, 24, 3],
]
const BROADLEAF_MAIN: Array<[number, number, number, number?, number?]> = [
  [-32, -80, 1.0, -10, 2], [8, -92, 1.1, 8, 1], [36, -72, 0.95, 16, 3], [-4, -62, 0.9, -12, 3],
  [-52, -60, 0.6, -20, 1], [52, -58, 0.55, 22, 2], [-16, -100, 0.7, 5, 2],
  [-62, -78, 0.42, -26, 3], [60, -84, 0.4, 20, 1],
]
const BROADLEAF_LIGHT: Array<[number, number, number, number?, number?]> = [
  [-18, -104, 0.72, -8, 3], [12, -110, 0.66, 12, 1], [-36, -90, 0.58, -18, 2],
]
const BROADLEAF_ACCENT: Array<[number, number, number, number?, number?]> = [
  [22, -88, 0.55, 14, 1], [-44, -78, 0.5, -16, 3],
]
// Foliage speckles (round 8 realism): tiny dots that break up the
// flat fill so the canopy reads as textured foliage, not one flat
// blob. Dark speckles = shadowed leaf clusters, light speckles =
// sunlit leaf tips. They inherit the variant fill and get darkened /
// lightened by the canopy-back / canopy-light brightness filters,
// so they stay in-season automatically. Positions sit inside the
// canopy silhouette (x -50..45, y -118..-65).
// MAPLE LEAF (round 15 realism, user's maple reference): a real
// maple crown is NOT a smooth blob — it is a mass of distinct
// 5-lobed star leaves with sky gaps between the clusters and dark
// limbs threading through. One leaf path (~28w x 30h, stem at the
// bottom), scattered across the canopy as the TOPMOST layer so the
// crown's outline breaks into individual leaves instead of a smooth
// scalloped edge. The scatter uses the per-season tone fills
// (.canopy-tone-1/2/3: red/orange/gold in autumn, greens in
// spring/summer, pale blues in winter), so it stays in-season
// automatically; the pine (variant b) is an evergreen and gets no
// maple leaves. Edge leaves poke past the blob silhouette on
// purpose — that broken leaf edge is what reads as a maple crown.
const MAPLE_LEAF_D =
  'M 0,-15 L 4,-7 L 12,-11 L 9,-2 L 16,0 L 8,3 L 11,10 L 3,7 L 2,15 L -2,15 L -3,7 L -11,10 L -8,3 L -16,0 L -9,-2 L -12,-11 L -4,-7 Z'
// Scatter: [x, y, scale, rotateDeg, tone] — dense in the crown
// mass, sparser toward the edges, with edge leaves at x ±55-68
// and y -70..-125 breaking the silhouette.
const MAPLE_SCATTER: Array<[number, number, number, number, number]> = [
  [-38, -88, 0.85, -18, 1], [-12, -108, 0.95, 8, 2], [14, -100, 0.9, 22, 3],
  [34, -80, 0.8, -12, 1], [-4, -76, 0.85, 14, 3], [-28, -70, 0.75, -24, 2],
  [24, -66, 0.7, 18, 2], [-48, -96, 0.8, -30, 3], [44, -96, 0.75, 26, 2],
  [6, -122, 0.8, -6, 1], [-20, -122, 0.7, 12, 3], [-58, -72, 0.65, -34, 1],
  [58, -70, 0.65, 30, 3], [-62, -92, 0.6, -20, 2], [60, -90, 0.6, 24, 1],
  [-8, -92, 0.7, -10, 2], [30, -112, 0.65, 16, 3], [-44, -112, 0.65, -16, 1],
  [48, -78, 0.6, 28, 2], [-52, -82, 0.6, -28, 3],
]
// High limbs (round 15): in the reference the dark limbs fork
// repeatedly and reach the very top of the crown. These ride OVER
// the light blobs (the lower branches sit under them), so the
// limbs thread visibly through the crown instead of hiding behind
// the foliage.
const BROADLEAF_TOP_LIMBS = [
  'M -6,-96 Q -18,-112 -34,-128',
  'M 8,-100 Q 22,-116 38,-130',
  'M 0,-92 Q -2,-112 -6,-132',
]
const BROADLEAF_SPECKLE_DARK: Array<[number, number, number]> = [
  [-40, -95, 3], [-10, -110, 2.5], [20, -100, 3], [40, -80, 2.5],
  [-25, -70, 3], [5, -75, 2.5], [-50, -70, 2], [30, -115, 2],
  [-55, -88, 2.5], [12, -88, 2], [-2, -98, 2.5], [48, -95, 2],
  [-18, -118, 2], [38, -68, 2.5],
]
const BROADLEAF_SPECKLE_LIGHT: Array<[number, number, number]> = [
  [-30, -105, 2.5], [0, -118, 2], [25, -92, 2.5], [-15, -85, 2],
  [45, -68, 2], [-45, -82, 2], [10, -65, 2.5],
  [-38, -112, 2], [18, -112, 2], [-8, -72, 2], [32, -104, 2], [-52, -96, 2],
]
const BROADLEAF_BRANCHES = [
  'M 0,-60 Q -16,-84 -34,-100',
  'M 0,-60 Q 3,-90 10,-114',
  'M 0,-60 Q 18,-82 34,-96',
  'M 0,-60 Q -8,-78 -20,-86',
  'M 0,-60 Q 10,-74 22,-80',
  // Longer limbs reaching high into the canopy — a real tree's
  // branches spread through the whole crown, not just its base.
  'M 0,-60 Q -22,-96 -44,-118',
  'M 0,-60 Q 24,-100 40,-122',
  'M -4,-58 Q -30,-70 -48,-76',
  // Forked sub-branches (round 11): short forks off the long limbs
  // so the branching reads as a real forked limb, not a single line.
  'M -22,-96 Q -30,-104 -38,-108',
  'M 24,-100 Q 32,-108 40,-112',
  'M -30,-70 Q -38,-74 -46,-76',
  // High forks (round 12, user's maple reference): in the reference
  // the dark limbs fork repeatedly and reach the very top of the
  // crown — a central leader plus two high side forks.
  'M -10,-90 Q -26,-108 -44,-124',
  'M 12,-96 Q 28,-112 46,-126',
  'M 0,-60 Q -4,-100 -2,-128',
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
// PINE — a real conifer, NOT a pile of stacked triangles (user,
// 2026-12-03): one tall tapered silhouette with a gently wavy edge
// (small notches suggest needle layers, but the outline is ONE
// continuous cone), layered needle branches drawn as short strokes
// angling down-and-out from the central trunk, tapering with height.
// The dark conical underlay (in Tree) keeps it one continuous tree;
// the branch strokes + twig tips give it conifer texture.
const PINE_CONE_D =
  'M -54,2 Q -48,-18 -40,-34 Q -46,-40 -38,-52 Q -32,-66 -26,-76 ' +
  'Q -30,-84 -22,-96 Q -16,-110 -10,-122 Q -6,-134 -2,-142 Q 0,-150 2,-142 ' +
  'Q 6,-130 10,-118 Q 18,-104 22,-92 Q 30,-80 26,-70 Q 34,-58 38,-48 ' +
  'Q 46,-36 40,-28 Q 50,-16 54,2 Q 28,9 0,8 Q -28,9 -54,2 Z'
// Needle-branch strokes: [x1, y1, x2, y2] — from the central trunk
// angling down-and-out, alternating sides, shorter toward the top
// (a real conifer's branches taper with height). Drawn over the cone
// in a darker green so the layers read.
const PINE_BRANCHES: Array<[number, number, number, number]> = [
  [-4, -18, -46, -6], [4, -18, 46, -6],
  [-3, -42, -40, -28], [3, -42, 40, -28],
  [-3, -64, -34, -50], [3, -64, 34, -50],
  [-2, -86, -28, -72], [2, -86, 28, -72],
  [-2, -106, -20, -94], [2, -106, 20, -94],
  [-1, -124, -13, -114], [1, -124, 13, -114],
]
const PINE_TWIGS = [
  'M -48,-10 Q -56,-14 -62,-20',
  'M 48,-8 Q 56,-12 62,-18',
  'M -38,-52 Q -46,-56 -52,-62',
  'M 40,-50 Q 48,-54 54,-60',
  'M 0,-128 Q -2,-136 -6,-142',
]

function Cluster({ blobs, className, d = FOLIAGE_BLOB_D }: { blobs: Array<[number, number, number, number?, number?]>; className?: string; d?: string }) {
  return (
    <g className={className ? `${className} foliage-cluster` : 'foliage-cluster'}>
      {blobs.map(([x, y, s, r, tone], i) => (
        <path key={i} d={d} className={tone ? `canopy-tone-${tone}` : undefined} transform={`translate(${x} ${y}) scale(${s})${r ? ` rotate(${r})` : ''}`} />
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
      {/* ROUND 16 FOLLOW-UP (user correction 2026-12-03 16:36): the
          tree does NOT slide any more. The old whole-tree translate
          (±52px) moved the planted position and the canopy's own
          ±30px slide detached it from the trunk. Now the .tree-sway
          group is pinned to identity (see driveScene) and the ONLY
          motion is the bend below: the whole tree rotates about its
          trunk base, trunk + canopy as one unit, amplitude coupled
          to the live wind speed. The ground shadow rides inside the
          sway group so it stays glued to the trunk base. */}
      <g className={`tree-sway tree-sway-${variant}`}>
        {/* Soft ground shadow so the tree sits on the ground. */}
        <ellipse cx={0} cy={1} rx={26} ry={5} fill="#000000" opacity={0.16} />
        {/* NATURAL BEND (round 10, reworked round 16 follow-up):
            the trunk + canopy flex about the trunk base — the top
            of the tree moves more than the base, like a real tree
            bending in the wind. The bend angle follows the live
            wind speed (±1.5° calm → ±7° at 40 km/h, see
            windBendAmplitudeDeg); the canopy rides INSIDE this
            group with only a tiny phase-lagged flex, so trunk and
            canopy can never separate. The shadow stays outside the
            bend group so it never slides off the trunk base. */}
        <g className={`tree-bend tree-bend-${variant}`}>
        {variant === 'b' ? (
          <>
            {/* ROUND 12 — wider pine trunk (±8, was ±6) so the
                vertical reads through the widget glass. */}
            <path className="tree-trunk" d="M -8,2 L -5,-30 L -3,-58 L 0,-66 L 3,-58 L 5,-30 L 8,2 Q 0,7 -8,2 Z" />
            {/* Bark roundness on the narrow pine trunk: light stripe
                lit side, dark stripe shaded side (round 11). */}
            <path d="M -6,0 Q -5,-28 -3,-56 L 0,-56 Q -2,-28 -4,0 Z" fill="rgba(255,255,255,0.15)" />
            <path d="M 3,0 Q 4,-28 2,-56 L 4,-56 Q 6,-28 5,0 Z" fill="rgba(0,0,0,0.28)" />
            <g className="tree-canopy tree-canopy-b">
            {/* ROUND 11 — CONE LIFT: the cone's wavy bottom edge sat
                at y≈+2, hiding all but ~10 units of trunk. The cone
                rides 26 units higher now, so ~26 units of tapered
                trunk show below it; the trunk top (-66) still reaches
                far into the cone, so it never detaches. */}
            <g transform="translate(0 -26)">
            {/* ONE tapered conifer silhouette (round 10): the pine is
                a single continuous cone with a wavy needle edge —
                never a stack of separate tiers. The dark underlay
                peeks out around the edges so the cone reads as one
                deep tree; the needle-branch strokes layer over it. */}
            <path d={PINE_CONE_D} transform="scale(1.05)" fill="#14532d" />
            <path d={PINE_CONE_D} />
            <g className="canopy-back" opacity={0.85}>
              <path d={PINE_CONE_D} transform="translate(3 2) scale(0.94)" />
            </g>
            {/* Layered needle branches: short strokes angling
                down-and-out from the trunk, tapering with height. */}
            <g stroke="#14532d" strokeWidth={2} fill="none" strokeLinecap="round">
              {PINE_BRANCHES.map(([x1, y1, x2, y2], i) => (
                <line key={i} x1={x1} y1={y1} x2={x2} y2={y2} />
              ))}
            </g>
            <g className="canopy-light" opacity={0.8}>
              <path d={PINE_CONE_D} transform="translate(-4 -6) scale(0.9)" fill="url(#canopyShade)" />
            </g>
            <g className="tree-snow" fill="#ffffff">
              <ellipse cx={0} cy={-14} rx={34} ry={5} />
              <ellipse cx={0} cy={-48} rx={27} ry={5} />
              <ellipse cx={0} cy={-80} rx={19} ry={4.5} />
              <ellipse cx={0} cy={-110} rx={12} ry={3.5} />
            </g>
            <g stroke="#14532d" strokeWidth={1.6} fill="none" strokeLinecap="round">
              {PINE_TWIGS.map((d, i) => (
                <path key={i} d={d} />
              ))}
            </g>
            </g>
          </g>
        </>
      ) : (
        <>
          {/* Tapered trunk with a gentle curve and a root flare at
              the base — a real trunk narrows as it rises and is
              never a straight-sided wedge. Light bark stripe on the
              lit (left) side + dark shade stripe on the shaded
              (right) side + two bark strokes give it roundness, so
              it reads as a round trunk, not a flat black rectangle.
              ROUND 12 — wider (±15, was ±12) and darker (see
              styles.css .tree-trunk) so the vertical reads
              unmistakably through the widget glass and in the clear
              bottom band. */}
          <path className="tree-trunk" d="M -15,2 Q -13,-30 -8,-56 L -3,-68 L 3,-66 Q 8,-40 11,-18 Q 13,-6 15,2 Q 5,9 -5,8 Q -13,7 -15,2 Z" />
          <path d="M -11,-2 Q -9,-30 -5,-56 L -1,-56 Q -5,-28 -6,-2 Z" fill="rgba(255,255,255,0.16)" />
          <path d="M 5,-2 Q 8,-30 4,-56 L 0,-56 Q 4,-28 3,-2 Z" fill="rgba(0,0,0,0.28)" />
          <g stroke="rgba(0,0,0,0.28)" strokeWidth={1.2} fill="none" strokeLinecap="round">
            <path d="M -8,-12 L -7,-26" />
            <path d="M 7,-20 L 8,-36" />
          </g>
          {/* The canopy group rides inside the bend group (round 16
              follow-up): it flexes only a little behind the trunk
              (phase-lagged, rotation-only, ≤±1.5° — see driveScene),
              so the crown trails the trunk like real foliage and can
              never slide off it. The seasonal dressing lives INSIDE
              it so snow / fruit / blossom move with the canopy
              instead of detaching from it. ROUND 11 — CANOPY LIFT:
              the canopy sat so low that only ~30 units of trunk
              showed below it, reading as a short black rectangle.
              The canopy rides 18 units higher now, so ~50 units of
              tapered trunk show; the trunk top (-68) still reaches
              20 units into the canopy, so it never detaches. */}
          <g className={`tree-canopy tree-canopy-${variant}`}>
            {/* ROUND 16 — canopy crispness: the canopy group carries
                the #canopyCrisp saturate filter (see defs) so the
                leaf colours stay vivid through the page-level wash.
                The pine branch above has no such group — the
                evergreen is untouched. */}
            <g transform="translate(0 -18)" filter="url(#canopyCrisp)">
            {cluster(
              <>
                <Cluster blobs={BROADLEAF_BACK} className="canopy-back" />
                <Cluster blobs={BROADLEAF_MAIN} className="canopy-main" />
                {/* Branches ride OVER the main mass (round 11): drawn
                    before it they were hidden behind the blobs; now
                    the limbs show through the crown and poke past the
                    silhouette edge, under the light layer. */}
                <g className="tree-branch">
                  {BROADLEAF_BRANCHES.map((d, i) => (
                    <path key={i} d={d} />
                  ))}
                </g>
                <Cluster blobs={BROADLEAF_ACCENT} className={accent} />
                <Cluster blobs={BROADLEAF_LIGHT} className="canopy-light" d={FOLIAGE_BLOB_D2} />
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
                <path d={FOLIAGE_BLOB_D} transform="translate(0 -82) scale(1.45)" fill="url(#canopyShade)" opacity={0.55} />
                {/* Maple-leaf scatter (round 15): distinct 5-lobed
                    leaves as the topmost foliage layer, breaking the
                    smooth blob silhouette into a real maple crown. */}
                <g className="maple-scatter">
                  {MAPLE_SCATTER.map(([x, y, s, r, tone], i) => (
                    <path key={i} d={MAPLE_LEAF_D} className={`canopy-tone-${tone} maple-leaf`} transform={`translate(${x} ${y}) scale(${s}) rotate(${r})`} />
                  ))}
                </g>
                {/* High limbs threading through the crown (round 15):
                    drawn over the light blobs so they read against
                    the foliage instead of hiding behind it. */}
                <g className="tree-branch">
                  {BROADLEAF_TOP_LIMBS.map((d, i) => (
                    <path key={i} d={d} />
                  ))}
                </g>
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
          </g>
        </>
        )}
        </g>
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
            in hue that the ridges merged into one flat shape.
            ROUND 16: the mid + near gradients gain a middle stop so
            the vertical falloff deepens smoothly instead of jumping
            from a pale top to a dark base — the near ridge reads as
            a lit slope falling into shadow. */}
        <linearGradient id="mountainFar-spring" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#dceccf" />
          <stop offset="1" stopColor="#c3d9ba" />
        </linearGradient>
        <linearGradient id="mountainNear-spring" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#7ba878" />
          <stop offset="0.55" stopColor="#6d9f6a" />
          <stop offset="1" stopColor="#5f915c" />
        </linearGradient>
        <linearGradient id="mountainFar-summer" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#d3e7c2" />
          <stop offset="1" stopColor="#b7d3a4" />
        </linearGradient>
        <linearGradient id="mountainNear-summer" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#639754" />
          <stop offset="0.55" stopColor="#568a49" />
          <stop offset="1" stopColor="#4a7d40" />
        </linearGradient>
        <linearGradient id="mountainFar-autumn" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#f8e4c6" />
          <stop offset="1" stopColor="#eac491" />
        </linearGradient>
        <linearGradient id="mountainNear-autumn" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#b97a38" />
          <stop offset="0.55" stopColor="#9a6428" />
          <stop offset="1" stopColor="#7a4d18" />
        </linearGradient>
        <linearGradient id="mountainFar-winter" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#eef3fa" />
          <stop offset="1" stopColor="#dde6f0" />
        </linearGradient>
        <linearGradient id="mountainNear-winter" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#93a8c2" />
          <stop offset="0.55" stopColor="#879cb6" />
          <stop offset="1" stopColor="#7c90ab" />
        </linearGradient>
        {/* Mid ridge gradients (round 13): a third ridge between the
            far and near ones, so the range reads as three depths of
            mountains in haze — not two flat triangles. */}
        <linearGradient id="mountainMid-spring" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#a8cf9e" />
          <stop offset="0.55" stopColor="#97c28e" />
          <stop offset="1" stopColor="#86b57e" />
        </linearGradient>
        <linearGradient id="mountainMid-summer" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#9cc184" />
          <stop offset="0.55" stopColor="#89b370" />
          <stop offset="1" stopColor="#77a45c" />
        </linearGradient>
        <linearGradient id="mountainMid-autumn" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#d9a75f" />
          <stop offset="0.55" stopColor="#c7934a" />
          <stop offset="1" stopColor="#b57e35" />
        </linearGradient>
        <linearGradient id="mountainMid-winter" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#c3d2e6" />
          <stop offset="0.55" stopColor="#b6c7de" />
          <stop offset="1" stopColor="#a9bcd4" />
        </linearGradient>
        {/* Cloud: bright top, soft grey base — a real cloud is
            brightest on top and slightly grey underneath, with a
            soft edge all round. */}
        <radialGradient id="cloudGrad" cx="0.5" cy="0.35" r="0.75">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="0.6" stopColor="#f4f7fb" />
          <stop offset="1" stopColor="#d7dee9" />
        </radialGradient>
        {/* Canopy light/shade: sunlit top-left, shadowed bottom-right
            — the overlay that makes a flat fill read as lit foliage.
            ROUND 16: softened (white 0.45→0.30, black 0.42→0.30) —
            the old overlay was a grey veil over the whole canopy
            that dulled the leaf colours further under the
            page-level sky wash, so the leaves read hazy. */}
        <radialGradient id="canopyShade" cx="0.32" cy="0.18" r="0.95">
          <stop offset="0" stopColor="#ffffff" stopOpacity="0.3" />
          <stop offset="0.4" stopColor="#ffffff" stopOpacity="0.04" />
          <stop offset="0.72" stopColor="#000000" stopOpacity="0.1" />
          <stop offset="1" stopColor="#000000" stopOpacity="0.3" />
        </radialGradient>
        {/* Canopy crispness (round 16): the blue-purple page-level
            sky wash + aurora blobs (styles.css — another agent's
            territory) veil the canopy band, so the leaves read hazy.
            This scene-internal filter lifts the broadleaf canopy's
            saturation back up (feColorMatrix is a per-pixel colour
            operation — no blur, no spread, so it cannot soften an
            edge). Applied to the canopy group only: the trunk and
            branches sit outside it, and snow/white/grey are
            unaffected by a saturate matrix. The pine is an
            evergreen and gets no filter. */}
        <filter id="canopyCrisp" x="-5%" y="-5%" width="110%" height="110%" color-interpolation-filters="sRGB">
          <feColorMatrix type="saturate" values="1.25" />
        </filter>
        {/* Puddle water (round 12, user's maple reference; round 14
            deeper): rain leaves standing water that mirrors the sky
            — a DARK blue gradient (pale lavender read as flat mist,
            not water), a bright sky streak, trunk reflections and
            sparkles. */}
        <radialGradient id="puddleGrad" cx="0.5" cy="0.4" r="0.75">
          <stop offset="0" stopColor="#bfdbfe" stopOpacity="0.95" />
          <stop offset="0.55" stopColor="#3b82f6" stopOpacity="0.85" />
          <stop offset="1" stopColor="#1d4ed8" stopOpacity="0.78" />
        </radialGradient>
        {/* Soft blur for the atmospheric haze veil between the
            mountain ridges (round 11). */}
        <filter id="softBlur" x="-20%" y="-20%" width="140%" height="140%">
          <feGaussianBlur stdDeviation="7" />
        </filter>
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
          peaks (updated to match these paths).
          ROUND 16: the skylines were still triangular — every slope
          one straight edge, every peak a symmetric Λ. Each slope is
          now kinked into 2–3 segments with a distinct slope break,
          and the main descents carry a shallow shoulder ledge
          before the steep drop, so no peak is a clean triangle.
          The four tallest apexes per ridge keep their exact
          coordinates, so the snow caps and the facet quads below
          stay valid; the facets now trace the kinked slopes
          instead of spanning straight chords.
          ROUND 17: the live check still read triangles — the kinks
          were too regular (same angles, even spacing, similar
          heights). The peaks are asymmetric now (long gentle rise,
          steep short fall, or the reverse), heights/widths vary,
          one far summit is a broad rounded dome instead of a Λ,
          saddles vary in depth, the mid ridge has real relief, and
          the near ridge's flat stretches carry small knolls. The
          eight snow-cap apexes are unchanged, and the facets +
          gullies trace the new slopes. The far gradients are paler
          too, so the far range melts into haze at the top. */}
      <path
        className="mountain-far"
        d="M -20,208 L 26,190 L 58,162 L 74,170 L 96,168 L 112,176 L 138,156 L 168,138 L 192,118 L 220,95 L 240,112 L 248,130 L 264,138 L 282,150 L 298,138 L 322,126 L 348,142 L 372,160 L 398,172 L 422,168 L 446,148 L 470,120 L 492,104 L 520,82 L 538,98 L 550,122 L 568,138 L 596,148 L 622,150 L 648,134 L 672,116 L 696,132 L 722,146 L 748,158 L 772,168 L 798,138 L 822,106 L 842,86 L 860,68 L 878,90 L 894,114 L 912,130 L 938,136 L 962,140 L 978,124 L 998,108 L 1012,104 L 1028,110 L 1044,126 L 1062,140 L 1088,152 L 1112,162 L 1138,140 L 1162,116 L 1182,102 L 1200,88 L 1218,102 L 1234,120 L 1252,130 L 1278,136 L 1302,142 L 1328,124 L 1352,108 L 1376,120 L 1402,130 L 1432,142 L 1460,150 L 1460,300 L -20,300 Z"
      />
      {/* Facet shading, far ridge (round 15): the far range was one
          flat gradient — every slope the same tone — so it read as a
          flat backdrop. Each major peak gets a pale sunlit left face
          and a shaded right face (kept faint so the haze still
          reads), following the same skyline segments as the ridge
          path. Painted under the haze veil, which softens them.
          ROUND 16: the faces trace the kinked slopes (apex → kink →
          valley) instead of straight chords, so they read as rock
          faces following the ridgeline. */}
      <g fill="#ffffff" opacity={0.16}>
        <path d="M 168,138 L 192,118 L 220,95 L 216,180 L 176,180 Z" />
        <path d="M 470,120 L 492,104 L 520,82 L 516,180 L 478,180 Z" />
        <path d="M 822,106 L 842,86 L 860,68 L 856,180 L 828,180 Z" />
        <path d="M 962,140 L 978,124 L 998,108 L 1012,104 L 1008,180 L 970,180 Z" />
        <path d="M 1162,116 L 1182,102 L 1200,88 L 1196,180 L 1168,180 Z" />
      </g>
      <g fill="#3c1e05" opacity={0.09}>
        <path d="M 220,95 L 240,112 L 248,130 L 264,138 L 260,180 L 226,180 Z" />
        <path d="M 520,82 L 538,98 L 550,122 L 568,138 L 564,180 L 526,180 Z" />
        <path d="M 860,68 L 878,90 L 894,114 L 912,130 L 908,180 L 866,180 Z" />
        <path d="M 1012,104 L 1028,110 L 1044,126 L 1062,140 L 1058,180 L 1018,180 Z" />
        <path d="M 1200,88 L 1218,102 L 1234,120 L 1252,130 L 1248,180 L 1206,180 Z" />
      </g>
      {/* Rock gullies on the far ridge (round 17): short dark strokes
          descending from the peaks, so the far slopes read as rocky
          mountainside instead of smooth triangles. Fainter and
          thinner than the near-ridge gullies — haze softens them. */}
      <g stroke="rgba(90,50,10,0.18)" strokeWidth={2} fill="none" strokeLinecap="round">
        <path d="M 220,95 L 226,122" />
        <path d="M 520,82 L 514,108" />
        <path d="M 860,68 L 866,94" />
        <path d="M 1200,88 L 1194,114" />
        <path d="M 1005,106 L 1000,130" />
      </g>
      {/* Atmospheric haze veil (round 11): a soft pale band in the
          valley between the ridges, so the far range reads as distant
          mountains in haze, not a flat cardboard layer. Painted
          between the ridges — the near ridge covers its lower half. */}
      <rect x={-20} y={132} width={1500} height={52} fill="#ffffff" opacity={0.16} filter="url(#softBlur)" />
      {/* Mid ridge (round 13): a third, middle-distance range between
          the far haze and the near ridge — its own jagged skyline and
          gradient, so the mountains read as a real range with depth. */}
      <path
        className="mountain-mid"
        d="M -20,200 L 6,188 L 30,178 L 56,184 L 80,190 L 106,172 L 130,158 L 156,168 L 180,176 L 206,160 L 224,150 L 238,142 L 254,160 L 280,172 L 306,158 L 330,146 L 352,158 L 380,172 L 406,164 L 430,158 L 456,170 L 480,186 L 506,164 L 530,152 L 554,162 L 580,174 L 606,166 L 630,160 L 656,172 L 680,186 L 706,164 L 730,144 L 752,158 L 780,170 L 806,162 L 830,156 L 856,168 L 880,178 L 906,162 L 930,146 L 954,160 L 980,172 L 1006,165 L 1030,160 L 1056,171 L 1080,184 L 1106,166 L 1130,148 L 1154,162 L 1180,172 L 1206,164 L 1230,158 L 1256,168 L 1280,176 L 1306,162 L 1330,152 L 1356,162 L 1380,170 L 1406,164 L 1430,160 L 1446,166 L 1460,172 L 1460,300 L -20,300 Z"
      />
      {/* Facet shading, mid ridge (round 15): same treatment as the
          far ridge — sunlit left faces, shaded right faces — so the
          middle distance reads as rock, not a flat band.
          ROUND 16: faces trace the kinked slopes (see far ridge). */}
      <g fill="#ffffff" opacity={0.15}>
        <path d="M 180,176 L 206,160 L 224,150 L 238,142 L 234,200 L 188,200 Z" />
        <path d="M 480,186 L 506,164 L 530,152 L 526,200 L 488,200 Z" />
        <path d="M 680,186 L 706,164 L 730,144 L 726,200 L 688,200 Z" />
        <path d="M 880,178 L 906,162 L 930,146 L 926,200 L 888,200 Z" />
        <path d="M 1080,184 L 1106,166 L 1130,148 L 1126,200 L 1088,200 Z" />
      </g>
      <g fill="#3c1e05" opacity={0.12}>
        <path d="M 238,142 L 254,160 L 280,172 L 276,200 L 244,200 Z" />
        <path d="M 530,152 L 554,162 L 580,174 L 576,200 L 536,200 Z" />
        <path d="M 730,144 L 752,158 L 780,170 L 776,200 L 736,200 Z" />
        <path d="M 930,146 L 954,160 L 980,172 L 976,200 L 936,200 Z" />
        <path d="M 1130,148 L 1154,162 L 1180,172 L 1176,200 L 1136,200 Z" />
      </g>
      <path
        className="mountain-near"
        d="M -20,218 L 12,202 L 40,190 L 66,176 L 90,165 L 114,174 L 140,182 L 166,162 L 190,145 L 214,156 L 240,168 L 266,144 L 290,122 L 312,136 L 340,155 L 366,164 L 390,172 L 416,158 L 440,145 L 458,138 L 474,142 L 490,140 L 514,152 L 540,165 L 566,178 L 590,188 L 616,168 L 640,150 L 666,138 L 690,128 L 714,140 L 740,155 L 766,164 L 790,172 L 816,155 L 840,140 L 866,137 L 890,135 L 914,146 L 940,160 L 966,168 L 990,175 L 1016,160 L 1040,145 L 1066,141 L 1090,138 L 1108,132 L 1124,134 L 1140,132 L 1164,144 L 1190,158 L 1216,166 L 1240,172 L 1266,160 L 1290,148 L 1316,144 L 1322,138 L 1340,142 L 1366,152 L 1390,162 L 1416,166 L 1440,168 L 1460,175 L 1460,300 L -20,300 Z"
      />
      {/* Sunlit skyline + rock gullies on the near ridge (round 11):
          a pale highlight along the ridge top and short dark gully
          strokes descending from the peaks, so the flat tan slope
          reads as a real rocky mountainside. */}
      {/* Facet shading (round 14): the ridge still read as flat
          triangles because every slope shared ONE flat fill. Each
          major peak now gets a sunlit left slope (pale) and a shaded
          right slope (dark) — the same jagged skyline, but the faces
          read as three-dimensional rock instead of a flat cutout. */}
      <g fill="#ffffff" opacity={0.12}>
        <path d="M 140,182 L 166,162 L 190,145 L 186,208 L 148,208 Z" />
        <path d="M 240,168 L 266,144 L 290,122 L 284,208 L 248,208 Z" />
        <path d="M 440,145 L 458,138 L 474,142 L 490,140 L 488,208 L 448,208 Z" />
        <path d="M 640,150 L 666,138 L 690,128 L 686,208 L 648,208 Z" />
        <path d="M 840,140 L 866,137 L 890,135 L 888,208 L 848,208 Z" />
        <path d="M 1090,138 L 1108,132 L 1124,134 L 1140,132 L 1136,208 L 1096,208 Z" />
        {/* Round 15 — the remaining high points (90, 1040, 1290)
            had no facets, so their slopes stayed flat.
            ROUND 16: faces trace the kinked slopes (see far ridge). */}
        <path d="M 40,190 L 66,176 L 90,165 L 86,208 L 48,208 Z" />
        <path d="M 990,175 L 1016,160 L 1040,145 L 1036,208 L 998,208 Z" />
        <path d="M 1240,172 L 1266,160 L 1290,148 L 1286,208 L 1248,208 Z" />
      </g>
      <g fill="#3c1e05" opacity={0.2}>
        <path d="M 190,145 L 214,156 L 240,168 L 236,208 L 196,208 Z" />
        <path d="M 290,122 L 312,136 L 340,155 L 336,208 L 296,208 Z" />
        <path d="M 490,140 L 514,152 L 540,165 L 536,208 L 496,208 Z" />
        <path d="M 690,128 L 714,140 L 740,155 L 736,208 L 696,208 Z" />
        <path d="M 890,135 L 914,146 L 940,160 L 936,208 L 896,208 Z" />
        <path d="M 1140,132 L 1164,144 L 1190,158 L 1186,208 L 1146,208 Z" />
        <path d="M 90,165 L 114,174 L 140,182 L 136,208 L 96,208 Z" />
        <path d="M 1040,145 L 1066,141 L 1090,138 L 1086,208 L 1046,208 Z" />
        <path d="M 1290,148 L 1316,144 L 1322,138 L 1340,142 L 1336,208 L 1296,208 Z" />
      </g>
      <path
        d="M -20,218 L 12,202 L 40,190 L 66,176 L 90,165 L 114,174 L 140,182 L 166,162 L 190,145 L 214,156 L 240,168 L 266,144 L 290,122 L 312,136 L 340,155 L 366,164 L 390,172 L 416,158 L 440,145 L 458,138 L 474,142 L 490,140 L 514,152 L 540,165 L 566,178 L 590,188 L 616,168 L 640,150 L 666,138 L 690,128 L 714,140 L 740,155 L 766,164 L 790,172 L 816,155 L 840,140 L 866,137 L 890,135 L 914,146 L 940,160 L 966,168 L 990,175 L 1016,160 L 1040,145 L 1066,141 L 1090,138 L 1108,132 L 1124,134 L 1140,132 L 1164,144 L 1190,158 L 1216,166 L 1240,172 L 1266,160 L 1290,148 L 1316,144 L 1322,138 L 1340,142 L 1366,152 L 1390,162 L 1416,166 L 1440,168 L 1460,175"
        fill="none"
        stroke="#e8c491"
        strokeOpacity={0.5}
        strokeWidth={2}
        strokeLinecap="round"
      />
      <g stroke="rgba(90,50,10,0.25)" strokeWidth={3} fill="none" strokeLinecap="round">
        <path d="M 290,122 L 296,148" />
        <path d="M 690,128 L 684,152" />
        <path d="M 890,135 L 898,158" />
        <path d="M 1140,132 L 1134,156" />
        <path d="M 490,140 L 496,162" />
        {/* Round 12 — more gullies so the slope reads as a rocky
            mountainside, not a flat tan triangle. */}
        <path d="M 170,130 L 176,154" />
        <path d="M 1010,102 L 1004,128" />
        <path d="M 1250,130 L 1256,152" />
        <path d="M 820,105 L 814,130" />
        <path d="M 40,190 L 46,212" />
        {/* Round 15 — gullies on the newly faceted peaks, so the
            extra faces read as rocky slopes, not clean triangles. */}
        <path d="M 90,165 L 96,188" />
        <path d="M 1040,145 L 1034,168" />
        <path d="M 1290,148 L 1296,170" />
        <path d="M 640,150 L 646,172" />
        <path d="M 840,140 L 834,162" />
      </g>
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
      {/* Soft sky clouds drifting slowly across the scene (JS-driven
          from the canvas rAF loop, round 11 — see driveScene; the CSS
          drift is the fallback). REALISM (round 10 + 11): each cloud
          is an irregular cumulus — a domed crown of varied circles,
          mid puffs, a flat shaded base, satellite puffs — never a
          row of equal ellipses. The old smooth ellipses read as flat
          white ovals, and the crowns sat above the visible band at
          wide viewports (the slice crop hides viewBox y < 75 at
          1919px), so the clusters sit low enough for the crown to
          show. Decorative sky band above the hills; they never sit
          over content. */}
      <g className="scene-cloud scene-cloud-1" fill="url(#cloudGrad)">
        <circle cx={288} cy={84} r={14} />
        <circle cx={316} cy={86} r={12} />
        <circle cx={262} cy={98} r={19} />
        <circle cx={296} cy={94} r={23} />
        <circle cx={330} cy={98} r={18} />
        <circle cx={240} cy={106} r={12} />
        <circle cx={352} cy={106} r={11} />
        <ellipse cx={298} cy={112} rx={72} ry={9} />
        <ellipse cx={298} cy={116} rx={64} ry={6} fill="#d7dee9" />
        <circle cx={196} cy={98} r={8} />
        <circle cx={394} cy={96} r={7} />
      </g>
      <g className="scene-cloud scene-cloud-2" fill="url(#cloudGrad)">
        <circle cx={888} cy={92} r={13} />
        <circle cx={914} cy={94} r={11} />
        <circle cx={862} cy={104} r={16} />
        <circle cx={896} cy={100} r={20} />
        <circle cx={930} cy={104} r={15} />
        <circle cx={842} cy={110} r={10} />
        <circle cx={950} cy={110} r={9} />
        <ellipse cx={896} cy={116} rx={58} ry={8} />
        <ellipse cx={896} cy={119} rx={52} ry={5} fill="#d7dee9" />
        <circle cx={818} cy={102} r={7} />
      </g>
      <g className="scene-cloud scene-cloud-3" fill="url(#cloudGrad)">
        <circle cx={1240} cy={92} r={16} />
        <circle cx={1270} cy={94} r={13} />
        <circle cx={1212} cy={106} r={20} />
        <circle cx={1248} cy={102} r={24} />
        <circle cx={1286} cy={106} r={19} />
        <circle cx={1188} cy={114} r={12} />
        <circle cx={1310} cy={114} r={11} />
        <ellipse cx={1248} cy={122} rx={84} ry={10} />
        <ellipse cx={1248} cy={126} rx={76} ry={6} fill="#d7dee9" />
        <circle cx={1136} cy={110} r={9} />
        <circle cx={1368} cy={108} r={8} />
      </g>
      <g className="scene-cloud scene-cloud-4" fill="url(#cloudGrad)" opacity={0.5}>
        <circle cx={612} cy={124} r={10} />
        <circle cx={632} cy={126} r={8} />
        <circle cx={594} cy={134} r={14} />
        <circle cx={620} cy={130} r={17} />
        <circle cx={646} cy={134} r={13} />
        <ellipse cx={620} cy={142} rx={42} ry={6} />
        <ellipse cx={620} cy={145} rx={38} ry={4} fill="#d7dee9" />
        <circle cx={566} cy={132} r={6} />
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
          — the ground reads as a real autumn floor, not a flat band.
          ROUND 13: denser (was 10+5) and in three tones, plus grass
          tufts breaking up the flat ground-front fill. */}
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
        <ellipse cx={180} cy={283} rx={2.6} ry={1.4} />
        <ellipse cx={340} cy={295} rx={3} ry={1.6} />
        <ellipse cx={480} cy={282} rx={2.4} ry={1.3} />
        <ellipse cx={640} cy={296} rx={2.8} ry={1.5} />
        <ellipse cx={960} cy={283} rx={2.6} ry={1.4} />
        <ellipse cx={1240} cy={295} rx={2.8} ry={1.5} />
      </g>
      <g className="ground-leaves" fill="#a52a1e" opacity={0.6}>
        <ellipse cx={200} cy={293} rx={2.6} ry={1.4} />
        <ellipse cx={500} cy={289} rx={2.4} ry={1.3} />
        <ellipse cx={780} cy={294} rx={2.6} ry={1.4} />
        <ellipse cx={1100} cy={290} rx={2.4} ry={1.3} />
        <ellipse cx={1400} cy={293} rx={2.6} ry={1.4} />
        <ellipse cx={80} cy={286} rx={2.4} ry={1.3} />
        <ellipse cx={600} cy={285} rx={2.6} ry={1.4} />
        <ellipse cx={1080} cy={295} rx={2.4} ry={1.3} />
        <ellipse cx={1360} cy={284} rx={2.6} ry={1.4} />
      </g>
      <g className="ground-leaves" fill="#d97706" opacity={0.6}>
        <ellipse cx={300} cy={290} rx={2.6} ry={1.4} />
        <ellipse cx={740} cy={286} rx={2.4} ry={1.3} />
        <ellipse cx={980} cy={292} rx={2.6} ry={1.4} />
        <ellipse cx={1160} cy={286} rx={2.4} ry={1.3} />
        <ellipse cx={40} cy={290} rx={2.6} ry={1.4} />
      </g>
      {/* Grass tufts on the ground-front (all seasons): short strokes
          breaking the flat band into real ground. */}
      <g stroke="rgba(70,40,8,0.35)" strokeWidth={1.4} fill="none" strokeLinecap="round">
        <path d="M 150,292 L 146,284 M 152,292 L 152,283 M 155,292 L 159,285" />
        <path d="M 380,290 L 376,282 M 382,290 L 382,281 M 385,290 L 389,283" />
        <path d="M 730,293 L 726,285 M 732,293 L 732,284 M 735,293 L 739,286" />
        <path d="M 1060,291 L 1056,283 M 1062,291 L 1062,282 M 1065,291 L 1069,284" />
        <path d="M 1290,292 L 1286,284 M 1292,292 L 1292,283 M 1295,292 L 1299,285" />
      </g>
      {/* Rain puddles (round 12, user's maple reference; round 13
          bigger; round 15 reworked): the reference's whole
          foreground is water mirroring the sky, with maple leaves
          floating on it. Three still pools on the ground — dark
          sky gradient, a bright sky streak, TALL tapered trunk-
          reflection spikes (the front-row trees mirror in the
          water — round 14's short blurred rects read as smudges,
          not reflections), a warm mirrored-canopy tint, ripple
          arcs, and 4-point star sparkles big enough to read at
          dashboard scale (round 14's 2px dots were invisible).
          Shown only while it rains (CSS:
          .app-bg[data-weather='rain'|'thunder'|'storm'] .puddle).
          Pool 1 sits at SVG x470 — in the dashboard's clear left
          bottom band (CSS x20–812) under the front-row trees, so
          it is the pool that actually shows on the dashboard; the
          other two show fully on the login page (no cards over the
          ground there). The pools paint BEFORE the trees, so the
          trunks stand at the waterline over their reflections. */}
      <g className="puddle">
        <ellipse cx={470} cy={276} rx={115} ry={19} fill="url(#puddleGrad)" />
        {/* Mirrored canopy: a blurred warm tint along the pool's top
            edge — the maple crown above reflects in the water. */}
        <ellipse cx={470} cy={268} rx={72} ry={5} fill="#ea580c" opacity={0.42} filter="url(#softBlur)" />
        <ellipse cx={470} cy={272} rx={68} ry={5} fill="#ffffff" opacity={0.7} />
        <g fill="#0f172a" opacity={0.52} filter="url(#softBlur)">
          <path d="M 416,259 L 424,259 L 421,289 Q 420,292 419,289 Z" />
          <path d="M 466,258 L 474,258 L 471,291 Q 470,294 469,291 Z" />
          <path d="M 516,260 L 523,260 L 520,288 Q 519,291 518,288 Z" />
        </g>
        <g fill="none" stroke="#ffffff" strokeWidth={1.5} opacity={0.45} strokeLinecap="round">
          <path d="M 400,282 Q 470,290 540,282" />
          <path d="M 420,288 Q 470,294 520,288" />
        </g>
        <path className="puddle-star" d="M 0,-7 L 1.8,-1.8 L 7,0 L 1.8,1.8 L 0,7 L -1.8,1.8 L -7,0 L -1.8,-1.8 Z" transform="translate(440 270)" fill="#ffffff" opacity={0.95} />
        <path d="M 440,260 L 440,280 M 430,270 L 450,270" stroke="#ffffff" strokeWidth={1.4} opacity={0.9} strokeLinecap="round" />
        <path className="puddle-star" d="M 0,-7 L 1.8,-1.8 L 7,0 L 1.8,1.8 L 0,7 L -1.8,1.8 L -7,0 L -1.8,-1.8 Z" transform="translate(505 282) scale(0.7)" fill="#ffffff" opacity={0.9} />
        <g className="ground-leaves" fill="#c2410c" opacity={0.9}>
          <ellipse cx={440} cy={278} rx={3.5} ry={1.8} />
          <ellipse cx={500} cy={280} rx={3} ry={1.6} />
          <ellipse cx={420} cy={282} rx={3} ry={1.6} />
        </g>
        <ellipse cx={920} cy={278} rx={130} ry={20} fill="url(#puddleGrad)" />
        <ellipse cx={920} cy={270} rx={82} ry={5} fill="#dc2626" opacity={0.42} filter="url(#softBlur)" />
        <ellipse cx={920} cy={274} rx={76} ry={5} fill="#ffffff" opacity={0.7} />
        <g fill="#0f172a" opacity={0.52} filter="url(#softBlur)">
          <path d="M 856,259 L 864,259 L 861,290 Q 860,293 859,290 Z" />
          <path d="M 916,258 L 924,258 L 921,292 Q 920,295 919,292 Z" />
          <path d="M 976,260 L 983,260 L 980,289 Q 979,292 978,289 Z" />
        </g>
        <g fill="none" stroke="#ffffff" strokeWidth={1.5} opacity={0.45} strokeLinecap="round">
          <path d="M 840,284 Q 920,292 1000,284" />
          <path d="M 865,290 Q 920,296 975,290" />
        </g>
        <path className="puddle-star" d="M 0,-7 L 1.8,-1.8 L 7,0 L 1.8,1.8 L 0,7 L -1.8,1.8 L -7,0 L -1.8,-1.8 Z" transform="translate(885 271)" fill="#ffffff" opacity={0.95} />
        <path d="M 885,261 L 885,281 M 875,271 L 895,271" stroke="#ffffff" strokeWidth={1.4} opacity={0.9} strokeLinecap="round" />
        <path className="puddle-star" d="M 0,-7 L 1.8,-1.8 L 7,0 L 1.8,1.8 L 0,7 L -1.8,1.8 L -7,0 L -1.8,-1.8 Z" transform="translate(960 284) scale(0.7)" fill="#ffffff" opacity={0.9} />
        <g className="ground-leaves" fill="#b91c1c" opacity={0.9}>
          <ellipse cx={880} cy={280} rx={3.5} ry={1.8} />
          <ellipse cx={950} cy={282} rx={3} ry={1.6} />
        </g>
        <ellipse cx={1300} cy={274} rx={105} ry={18} fill="url(#puddleGrad)" />
        <ellipse cx={1300} cy={266} rx={66} ry={5} fill="#d97706" opacity={0.42} filter="url(#softBlur)" />
        <ellipse cx={1300} cy={270} rx={62} ry={5} fill="#ffffff" opacity={0.7} />
        <g fill="#0f172a" opacity={0.52} filter="url(#softBlur)">
          <path d="M 1251,258 L 1259,258 L 1256,286 Q 1255,289 1254,286 Z" />
          <path d="M 1296,257 L 1304,257 L 1301,288 Q 1300,291 1299,288 Z" />
          <path d="M 1341,259 L 1348,259 L 1345,285 Q 1344,288 1343,285 Z" />
        </g>
        <g fill="none" stroke="#ffffff" strokeWidth={1.5} opacity={0.45} strokeLinecap="round">
          <path d="M 1235,280 Q 1300,288 1365,280" />
          <path d="M 1255,286 Q 1300,292 1345,286" />
        </g>
        <path className="puddle-star" d="M 0,-7 L 1.8,-1.8 L 7,0 L 1.8,1.8 L 0,7 L -1.8,1.8 L -7,0 L -1.8,-1.8 Z" transform="translate(1270 268)" fill="#ffffff" opacity={0.95} />
        <path d="M 1270,258 L 1270,278 M 1260,268 L 1280,268" stroke="#ffffff" strokeWidth={1.4} opacity={0.9} strokeLinecap="round" />
        <path className="puddle-star" d="M 0,-7 L 1.8,-1.8 L 7,0 L 1.8,1.8 L 0,7 L -1.8,1.8 L -7,0 L -1.8,-1.8 Z" transform="translate(1335 279) scale(0.7)" fill="#ffffff" opacity={0.9} />
        <g className="ground-leaves" fill="#d97706" opacity={0.9}>
          <ellipse cx={1275} cy={276} rx={3.5} ry={1.8} />
          <ellipse cx={1330} cy={278} rx={3} ry={1.6} />
        </g>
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
          they are fully, sharply visible.
          ROUND 13 — DIAGNOSIS (measured 2026-12-03 on the deployed
          demo): the driver was never broken — transform attributes
          change every frame, trunk rects swing +/-30-60px in 10s,
          and enlarged bottom-band crops show the front-row trees
          shifting ~100px in 10s. The live check's "static tree" was
          the BACK-row tree at SVG (760,210), which sits BEHIND the
          "recent customers" widget card — its painted pixels can
          never change there. The front row is BIGGER now (s
          1.30-1.50, was 1.15-1.35) with thicker, darker trunks, so
          the bottom band reads as a prominent living treeline. */}
      <Tree x={70} y={296} s={1.4} variant="a" />
      <Tree x={185} y={297} s={1.3} variant="b" />
      <Tree x={300} y={296} s={1.5} variant="c" />
      <Tree x={415} y={297} s={1.35} variant="a" />
      <Tree x={530} y={296} s={1.45} variant="b" />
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

export default function WeatherBackground({ season, weather, animationParts }: WeatherBackgroundProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  // ANIMATION TOGGLES (2026-12-04): the effective parts live in
  // state so the render (aurora spans) and the effects (accent
  // scheduler) react to a toggle; the canvas loop reads the ref
  // mirror per frame so a toggle takes effect without re-running
  // the effect. The prop wins when present; the html attributes are
  // the fallback. A MutationObserver re-resolves when the Settings
  // side flips an attribute, so toggling is live with no reload.
  const [parts, setParts] = useState<AnimationParts>(() => resolveAnimationParts(animationParts))
  const partsRef = useRef(parts)
  useEffect(() => {
    partsRef.current = parts
  }, [parts])
  useEffect(() => {
    const sync = () => {
      const next = resolveAnimationParts(animationParts)
      setParts((prev) => (sameAnimationParts(prev, next) ? prev : next))
    }
    sync()
    const attrs = ANIMATION_PARTS.flatMap((id) => [
      `data-anim-${id.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`,
      `data-anim-${id.toLowerCase()}`,
    ])
    const observer = new MutationObserver(sync)
    observer.observe(document.documentElement, { attributes: true, attributeFilter: attrs })
    return () => observer.disconnect()
  }, [animationParts])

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

  // ACCENT SCATTER (accentCycle split, 2026-12-06): assigns each
  // accent host ONE random slot, once, plus a MutationObserver for
  // hosts added later. Gated strictly on `accents`: when accents
  // flips OFF every [data-accent-slot] is stripped, so no mark can
  // survive accents-off (a slot left on a host must never render a
  // mark — the LMP lesson from the same day). No tick, no phase
  // changes — marks are STATIC while the cycle is off. Reduced
  // motion: unchanged from before the split — no slots are assigned
  // at all (the old combined effect returned before enrolling).
  useEffect(() => {
    const reduced =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (!parts.accents || reduced) {
      document.querySelectorAll('[data-accent-slot]').forEach((host) => {
        host.removeAttribute('data-accent-slot')
      })
      return undefined
    }
    const enroll = (host: Element) => {
      if (host.hasAttribute('data-accent-slot')) return
      host.setAttribute('data-accent-slot', String(Math.floor(Math.random() * 4)))
    }
    document.querySelectorAll(ACCENT_HOSTS).forEach(enroll)
    const observer = new MutationObserver((mutations) => {
      for (const m of mutations) {
        for (const node of Array.from(m.addedNodes)) {
          if (!(node instanceof Element)) continue
          if (node.matches(ACCENT_HOSTS)) enroll(node)
          node.querySelectorAll(ACCENT_HOSTS).forEach(enroll)
        }
      }
    })
    observer.observe(document.body, { childList: true, subtree: true })
    return () => {
      observer.disconnect()
    }
  }, [parts.accents])

  // LIVING ACCENTS (user, 2026-12-03): a settled leaf must not sit
  // frozen on a button forever — occasionally it SLIDES OFF the
  // button and falls away, and after a while a NEW leaf falls and
  // lands on the button again, at a random spot and a random time.
  // The cycle repeats at random intervals across different buttons,
  // so the buttons always look alive. The mechanism is
  // season-agnostic (the same cycle moves a snow cap, a fruit or a
  // blossom): it animates the ::after mark via host classes
  // (styles.css .accent-leaving/.accent-landing/.accent-gone) and
  // re-rolls the landing slot ([data-accent-slot], styles.css) on
  // every landing. It never covers text and never blocks clicks:
  // the mark only ever sits on the top/bottom edge bands — the same
  // four slots the static scatter uses — and the ::after stays
  // pointer-events:none. Reduced motion: the cycle never starts and
  // the static scatter stays as-is.
  // ANIMATION TOGGLES (2026-12-04 / 2026-12-06): the living-accent
  // cycle only runs while BOTH 'accents' and 'accentCycle' are ON —
  // when either flips OFF the cleanup below stops the 700ms tick,
  // disconnects the observer AND strips the phase classes, so a host
  // left mid-'gone' shows its static mark again instead of none.
  // The scatter (above) owns slot assignment; this effect only
  // tracks hosts that already HAVE a slot, enrolling them lazily
  // (the scatter may add hosts after this effect mounts).
  useEffect(() => {
    if (!parts.accents || !parts.accentCycle) return undefined
    // jsdom (tests) has no matchMedia; real browsers always do.
    const reduced =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (reduced) return undefined
    type AccentPhase = 'settled' | 'leaving' | 'gone' | 'landing'
    interface AccentState { phase: AccentPhase; until: number; slot: number }
    const states = new Map<Element, AccentState>()
    const rand = (min: number, max: number) => min + Math.random() * (max - min)
    const enroll = (host: Element) => {
      if (states.has(host)) return
      const slotAttr = host.getAttribute('data-accent-slot')
      if (slotAttr === null) return
      const slot = Number(slotAttr)
      // ROUND 13 — the first wave was synchronised: every host
      // enrolled at once with settled-until 4-20s, so ~30-40 of 53
      // hosts were 'gone' at the same time and the page read as
      // having no settled marks at all. Stagger the first cycle
      // widely (2-30s) and shorten 'gone' (4-12s) so marks are
      // usually visible from the start.
      states.set(host, { phase: 'settled', until: performance.now() + rand(2000, 30000), slot: Number.isNaN(slot) ? 0 : slot })
    }
    document.querySelectorAll(ACCENT_HOSTS).forEach(enroll)
    const observer = new MutationObserver((mutations) => {
      for (const m of mutations) {
        for (const node of Array.from(m.addedNodes)) {
          if (!(node instanceof Element)) continue
          if (node.matches(ACCENT_HOSTS)) enroll(node)
          node.querySelectorAll(ACCENT_HOSTS).forEach(enroll)
        }
      }
    })
    observer.observe(document.body, { childList: true, subtree: true })
    const tick = () => {
      const now = performance.now()
      // Lazily enroll hosts the scatter slotted after this effect
      // mounted (or re-slotted while the cycle was off).
      document.querySelectorAll(ACCENT_HOSTS).forEach(enroll)
      let busy = 0
      for (const [host, st] of states) {
        if (!host.isConnected) {
          states.delete(host)
          continue
        }
        if (now < st.until) continue
        if (st.phase === 'settled') {
          if (busy >= 6) { st.until = now + 2000; continue }
          busy++
          host.classList.add('accent-leaving')
          st.phase = 'leaving'
          st.until = now + 1300
        } else if (st.phase === 'leaving') {
          host.classList.remove('accent-leaving')
          host.classList.add('accent-gone')
          st.phase = 'gone'
          st.until = now + rand(4000, 12000)
        } else if (st.phase === 'gone') {
          if (busy >= 6) { st.until = now + 2000; continue }
          busy++
          let slot = Math.floor(Math.random() * 4)
          if (slot === st.slot) slot = (slot + 1) % 4
          st.slot = slot
          host.setAttribute('data-accent-slot', String(slot))
          host.classList.remove('accent-gone')
          host.classList.add('accent-landing')
          st.phase = 'landing'
          st.until = now + 900
        } else {
          host.classList.remove('accent-landing')
          st.phase = 'settled'
          st.until = now + rand(8000, 25000)
        }
      }
    }
    const id = window.setInterval(tick, 700)
    return () => {
      window.clearInterval(id)
      observer.disconnect()
      // A host left mid-'gone' when the cycle turns off would
      // otherwise show no mark at all — strip every phase class so
      // the static scatter mark shows again.
      document.querySelectorAll('.accent-leaving, .accent-gone, .accent-landing').forEach((host) => {
        host.classList.remove('accent-leaving', 'accent-gone', 'accent-landing')
      })
    }
  }, [parts.accents, parts.accentCycle])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
    // Reduced motion: static seasonal scene + gradient only — no canvas
    // loop, no particles (the canvas stays blank and transparent).
    if (reduced.matches) return undefined

    // JS-DRIVEN SCENE MOTION (round 11): the CSS animations on the
    // SVG trees/clouds run in Playwright (bounding rects move
    // ±18–59px in 10s) but the cloud browser's screenshots show
    // pixel-identical trees 10s apart — the CSS animation does not
    // reliably reach a real browser's painted frames. So the sway is
    // driven here, from the same rAF loop that paints the canvas
    // (which demonstrably updates in every browser): each frame sets
    // the transform attribute on the sway/bend/canopy/cloud groups.
    // The CSS animations are switched off for these groups
    // (weather-motion.css `.js-sway`) so the two drivers never fight.
    // The class is added once and left on: the effect re-runs on
    // season/weather change and re-queries the groups below.
    const sceneEl = document.querySelector('.weather-scene')
    if (sceneEl) sceneEl.classList.add('js-sway')
    const variantOf = (el: Element): 'a' | 'b' | 'c' => {
      const cls = el.getAttribute('class') ?? ''
      if (cls.includes('-b')) return 'b'
      if (cls.includes('-c')) return 'c'
      return 'a'
    }
    const swayEls = Array.from(document.querySelectorAll('.weather-scene .tree-sway')).map((el) => el as SVGGElement)
    const bendEls = Array.from(document.querySelectorAll('.weather-scene .tree-bend')).map((el) => ({
      el: el as SVGGElement,
      params: SWAY_PARAMS[variantOf(el)].bend,
    }))
    const canopyEls = Array.from(document.querySelectorAll('.weather-scene .tree-canopy')).map((el) => ({
      el: el as SVGGElement,
      // The lag trails ITS OWN tree's bend (same variant, same
      // period/delay), evaluated 0.7s earlier in the cycle.
      params: SWAY_PARAMS[variantOf(el)].bend,
    }))
    const cloudEls = Array.from(document.querySelectorAll('.weather-scene .scene-cloud')).map((el, i) => ({
      el: el as SVGGElement,
      params: CLOUD_DRIFT[i % CLOUD_DRIFT.length],
    }))
    // The slide is gone for good: pin every .tree-sway group to
    // identity once, so the tree base can never drift even if a
    // stale transform lingers (e.g. after a hot reload).
    for (const el of swayEls) el.setAttribute('transform', 'translate(0 0)')
    // ANIMATION TOGGLES (2026-12-04): when a part is OFF its
    // transforms are reset once (trees/clouds freeze at their
    // planted/base pose — never mid-swing) and never written again.
    // PHONE LIGHTENING (2026-12-04): the scene driver runs every
    // other frame on small screens (12 writes/frame instead of 24)
    // and the canopy lag is skipped — the canopy rides inside the
    // bend group, so at phone size the lag flex is invisible anyway.
    let sceneFrame = 0
    let swayPinned = false
    let cloudsPinned = false
    const driveScene = (now: number) => {
      const ap = partsRef.current
      const phone = width < 640
      sceneFrame++
      if (phone && sceneFrame % 2 === 0) return
      const t = now / 1000
      // ROUND 16 FOLLOW-UP (user correction 2026-12-03 16:36) — ONE
      // motion only: the whole tree rotates about its trunk base
      // (bend). NO slide (the old ±52px whole-tree translate moved
      // the planted position) and NO independent canopy slide/lean
      // (the old ±30px canopy translate on its own 5s sine slid the
      // crown off the trunk). The bend amplitude follows the LIVE
      // wind speed (weather.windSpeedKmh, Open-Meteo wind_speed_10m):
      // ±1.5° calm → ±7° at 40 km/h, clamped. The canopy rides
      // inside the bend group and only flexes a little behind the
      // trunk (phase-lagged, rotation-only, ≤±1.5°), so it can
      // never detach.
      if (ap.sway) {
        swayPinned = false
        const windAmp = windBendAmplitudeDeg(weather.windSpeedKmh)
        const speed = windSwaySpeedFactor(weather.windSpeedKmh)
        for (const g of bendEls) {
          // Rotate about the trunk base (local origin 0,0).
          g.el.setAttribute(
            'transform',
            `rotate(${swayValue({ ...g.params, amplitude: windAmp }, t * speed).toFixed(2)})`,
          )
        }
        if (!phone) {
          for (const g of canopyEls) {
            // Lag: the crown trails the trunk — same sine, 0.7s earlier
            // in the cycle, a fraction of the bend angle, rotation-only
            // about the trunk top (0,-60). It flexes; it never slides.
            const lag = Math.max(
              -CANOPY_LAG_MAX_DEG,
              Math.min(
                CANOPY_LAG_MAX_DEG,
                swayValue(
                  { ...g.params, amplitude: windAmp * CANOPY_LAG_FRACTION },
                  (t - CANOPY_LAG_SECONDS) * speed,
                ),
              ),
            )
            g.el.setAttribute('transform', `rotate(${lag.toFixed(2)} 0 -60)`)
          }
        }
      } else if (!swayPinned) {
        // Sway OFF: trees stand still at their planted pose — the
        // bend/canopy transforms are removed, never frozen mid-swing.
        for (const g of bendEls) g.el.removeAttribute('transform')
        for (const g of canopyEls) g.el.removeAttribute('transform')
        swayPinned = true
      }
      if (ap.clouds) {
        cloudsPinned = false
        for (const c of cloudEls) {
          c.el.setAttribute('transform', `translate(${swayValue(c.params, t).toFixed(2)} 0)`)
        }
      } else if (!cloudsPinned) {
        // Clouds OFF: the SVG clouds sit at their base pose (the CSS
        // rule html[data-anim-clouds="0"] hides them entirely) and
        // the per-frame writes stop.
        for (const c of cloudEls) c.el.removeAttribute('transform')
        cloudsPinned = true
      }
    }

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
    // ANIMATION TOGGLES (2026-12-04): when every canvas part AND both
    // SVG parts are OFF, step() clears the canvas once and then idles
    // — canvasCleared tracks that one clear.
    let canvasCleared = false
    // Night stars: fixed positions in the sky band (top half of the
    // viewport), rebuilt on resize so they always cover the sky.
    // Each star twinkles on its own slow cycle (drawn in step()).
    let stars: Array<{ x: number; y: number; r: number; phase: number; speed: number; bright: boolean }> = []
    let dark = document.documentElement.dataset.theme === 'dark'

    // ROUND 14 — MEASURED DISC BAND: every celestial disc rides in
    // the genuinely clear top sky band, measured from the LIVE DOM —
    // below the topbar, above the first content row — instead of a
    // height fraction. The old anchors failed both ways: on desktop
    // the dawn/dusk discs sat at height-70 in the bottom strip,
    // where the widget cards cover their tops (cards end ~y915 at
    // 1919x998) and the tan ground swallows their bottoms, so no
    // disc ever read; on narrow screens gy = height*0.075 lands
    // BEHIND the topbar whenever the viewport is short (at
    // 886x800, gy=60 against a 62px topbar). Measured: topbar
    // bottom (0 when there is none, e.g. login) to the top of the
    // first stat box / content card; the disc centres on that band
    // with a radius that fits it with margin. Re-measured on resize
    // and every 2s (navigation, collapsing widgets) — the effect
    // does not re-run on route change. Null = no measurable band
    // (login / unknown layout): step() falls back to 0.115h.
    let discBand: { gy: number; r: number } | null = null
    // ROUND 15 — login obstacle rects (item 1): the hero, form,
    // social panel and top controls are the login page's solid
    // surfaces; the disc must clear each of them (see
    // placeDiscClearOfRect). Empty on non-login pages. Re-measured
    // with the disc band (resize + every 2s) so navigation and
    // layout shifts are picked up.
    let loginRects: LoginRect[] = []
    const measureDiscBand = () => {
      loginRects = []
      if (document.querySelector('.login-container')) {
        for (const sel of ['.login-hero', '.login-form', '.social-panel', '.login-top-controls']) {
          const el = document.querySelector(sel)
          if (!el) continue
          const b = el.getBoundingClientRect()
          if (b.width > 0 && b.height > 0) {
            loginRects.push({ left: b.left, top: b.top, right: b.right, bottom: b.bottom })
          }
        }
      }
      const topbar = document.querySelector('.layout-topbar')
      const top = topbar ? topbar.getBoundingClientRect().bottom : 0
      let bottom = Number.POSITIVE_INFINITY
      for (const sel of ['.summary-box', '.glass-card.chart-card', '.page-grid > *']) {
        for (const el of Array.from(document.querySelectorAll(sel))) {
          const t = el.getBoundingClientRect().top
          if (t > top + 20 && t < bottom) bottom = t
        }
        if (bottom !== Number.POSITIVE_INFINITY) break
      }
      if (bottom === Number.POSITIVE_INFINITY || bottom - top < 64) {
        discBand = null
        return
      }
      const r = Math.max(24, Math.min(52, (bottom - top - 14) / 2))
      discBand = { gy: (top + bottom) / 2, r }
    }

    const resize = () => {
      const parent = canvas.parentElement
      const w = parent ? parent.clientWidth : window.innerWidth
      const h = parent ? parent.clientHeight : window.innerHeight
      // PHONE LIGHTENING (2026-12-04): cap the canvas backing store
      // at DPR 1 on small screens — a 360px phone at DPR 2 repaints a
      // 720x1600 backing store every frame; DPR 1 halves the pixels.
      dpr = Math.min(window.devicePixelRatio || 1, w < 640 ? 1 : 2)
      width = Math.max(1, w)
      height = Math.max(1, h)
      canvas.width = Math.round(width * dpr)
      canvas.height = Math.round(height * dpr)
      canvas.style.width = `${width}px`
      canvas.style.height = `${height}px`
      measureDiscBand()
      // PHONE LIGHTENING (2026-12-04): 70 stars instead of 220 (15
      // bright ones with sparkles instead of 50) — the night field
      // stays readable at phone size with a third of the arcs.
      const phone = width < 640
      const starCount = phone ? 70 : 220
      stars = Array.from({ length: starCount }, (_, i) => ({
        x: rand(0, 1),
        y: rand(0.02, 0.55),
        // ROUND 13 — the old 150 stars at 1.0-3.0px and 0.55 alpha
        // under rain read as a handful of tiny faint dots, not a
        // starfield. Bigger (1.5-4.0px), more bright ones with
        // sparkles (30, was 20), and a wider sky band.
        // ROUND 13 fix-up — the deployed check still read them as
        // a few faint dots: bigger again (2.0-5.0px), 50 bright
        // ones, so DOZENS are clearly visible in an enlarged sky
        // crop even through live rain.
        r: rand(2.0, 5.0),
        phase: rand(0, Math.PI * 2),
        speed: rand(0.4, 1.2),
        bright: i < (phone ? 15 : 50),
      }))
      build()
    }

    // Particle budget: capped by viewport area; phones get a smaller cap
    // so a 412px screen never pays desktop particle counts.
    // PHONE LIGHTENING (2026-12-04): phone caps are ~1/3 of the old
    // ones (leaves 150 -> 50, petals 120 -> 40, motes 30/24 -> 10/8,
    // snow 140 -> 45, rain 70/110 -> 25/35, streaks 8 -> 5, clouds
    // 11 -> 4, fogbanks 7 -> 3) and the per-kind floor drops 8 -> 3,
    // so a phone never spawns a kind's minimum just to fill the field.
    // Desktop caps are unchanged.
    const budget = (per: number, phoneMax: number, desktopMax: number) => {
      const area = width * height
      const cap = width < 640 ? phoneMax : desktopMax
      const floor = width < 640 ? 3 : 8
      return Math.min(cap, Math.max(floor, Math.round(area / per)))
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
          // REALISM (round 10): two depths — far clouds are smaller
          // and dimmer, near clouds larger and brighter — and every
          // cloud gets its own irregular lobe layout at spawn (7–9
          // puffs of varied size, asymmetric), so no two clouds
          // share a silhouette and none reads as a flat white blob.
          // ROUND 11: the layout is DOMED, not flat — a tall crown
          // puff on top, mid puffs, a base row, and tiny satellite
          // puffs at the silhouette edges that break the smooth oval
          // outline (the live check read the old layout as small
          // flat ovals). The draw() pass adds a satellite bump per
          // lobe for a ragged cumulus edge.
          base.size = Math.random() < 0.45 ? rand(200, 300) : rand(360, 520)
          base.y = rand(0, height * 0.38)
          base.vx = rand(38, 58) * (wind.x >= 0 ? 1 : -1) + wind.x * 0.25
          base.vy = 0
          // Storm clouds are darker and heavier.
          // ROUND 17 fix-up 3 — raised so the clouds hold contrast
          // against the pale seasonal sky: the old 0.40–0.70 left
          // the sprite clouds reading as haze (bright-area 6–20x
          // below the old solid arcs). Far clouds stay dimmer than
          // near ones (depth), both are more opaque now.
          base.alpha = storm ? rand(0.6, 0.75) : base.size < 300 ? rand(0.5, 0.6) : rand(0.65, 0.8)
          base.lobes = [
            { dx: 0, dy: -0.3, r: rand(0.2, 0.27) },
            { dx: -0.22, dy: -0.18, r: rand(0.15, 0.22) },
            { dx: 0.24, dy: -0.16, r: rand(0.14, 0.21) },
            { dx: -0.42, dy: -0.05, r: rand(0.12, 0.18) },
            { dx: 0.42, dy: -0.04, r: rand(0.12, 0.18) },
            { dx: -0.14, dy: -0.02, r: rand(0.13, 0.19) },
            { dx: 0.16, dy: 0, r: rand(0.12, 0.18) },
            { dx: 0, dy: 0.02, r: rand(0.14, 0.2) },
            { dx: -0.55, dy: -0.08, r: rand(0.05, 0.08) },
            { dx: 0.56, dy: -0.02, r: rand(0.05, 0.08) },
          ]
          break
        case 'fogbank':
          base.size = rand(280, 520)
          // ROUND 17 — fog lives in the valley/sky band ABOVE the
          // tree line, never over the canopies: y 0.15–0.45 of the
          // height keeps even the widest bank's lower edge above the
          // scene strip (scene top = height - min(36vh, 300px)).
          // The old 0.25–0.95 range let banks drift right across the
          // treeline and veil the trees.
          base.y = rand(height * 0.15, height * 0.45)
          base.vx = rand(4, 10) * (wind.x >= 0 ? 1 : -1) + wind.x * 0.2
          base.vy = 0
          base.alpha = rand(0.08, 0.16)
          // ROUND 17 — a real fog bank is LAYERED, not one smooth
          // ellipse: five wide flat puffs along a horizontal line,
          // varied sizes/heights, so the bank has internal density
          // variation and a ragged edge. Drawn from the soft puff
          // sprite (see draw()) on every screen size — the old
          // phone-only flat low-alpha ellipse is gone.
          base.lobes = [
            { dx: -0.42, dy: -0.02, r: rand(0.16, 0.2) },
            { dx: -0.2, dy: 0.03, r: rand(0.2, 0.26) },
            { dx: 0, dy: -0.03, r: rand(0.22, 0.28) },
            { dx: 0.22, dy: 0.02, r: rand(0.18, 0.24) },
            { dx: 0.44, dy: -0.01, r: rand(0.14, 0.19) },
          ]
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
            // ROUND 13 — veins 26 points darker (was 20) so they
            // read against the blade at 10-17px.
            base.vein = `hsla(${base.hue}, 75%, ${Math.max(14, light - 26).toFixed(0)}%, ${(base.alpha * 0.9).toFixed(2)})`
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
      // NOTE (2026-12-04, toggles): build() deliberately spawns ALL
      // kinds regardless of the toggles — the per-frame skip in
      // step() is what hides an OFF kind. Spawning only ON kinds
      // would leave nothing to draw when a part is toggled back ON
      // until the next resize; spawn-all + skip-per-frame makes the
      // toggle instant in both directions. The phone caps below are
      // the lightening, not gating.
      if (live) {
        // Clouds FIRST (far background, behind the seasonal
        // ambience) so leaves/petals fall IN FRONT of them instead of
        // being dimmed by a cloud drawn over them. Count per
        // getCloudCount: cloudy 7, rain/snow/fog 5 (overcast skies
        // show clouds), storm bank +4 — the live demo is overcast,
        // so these are the clouds the user actually sees.
        // PHONE: at most 4 clouds (was 0-11, same as desktop) — each
        // cloud is ~60 arcs x 3 passes, so 11 clouds is ~700
        // arcs/frame on a phone.
        const cloudCount = getCloudCount(kind, storm)
        push('cloud', width < 640 ? Math.min(4, cloudCount) : cloudCount)
        if (kind === 'fog') push('fogbank', width < 640 ? 3 : 7)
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
      if (season === 'autumn') push('leaf', budget(2500, 50, 400))
      else if (season === 'spring') push('petal', budget(3000, 40, 320))
      else if (season === 'summer') push('mote', budget(22000, 10, 48))
      else push('mote', budget(26000, 8, 40))
      if (live) {
        // Snow: ~2.2x the old count (114 → ~256 on a 1280x800
        // desktop) on top of the bigger/brighter flakes above.
        if (kind === 'snow') push('flake', budget(4000, 45, 260))
        if (kind === 'rain' || kind === 'thunder') {
          // Storm: ~60% more drops, falling faster (see spawn).
          push('drop', storm ? budget(4500, 35, 220) : budget(7000, 25, 140))
        }
        // 'clear' needs no extra motes: the seasonal ambience above
        // already provides them in summer/winter, and autumn/spring
        // have leaves/petals instead (the season, not dust, is the
        // ambience).
        if (weather.windSpeedKmh >= WIND_STREAK_THRESHOLD_KMH) {
          push('streak', budget(60000, 5, 14))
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
        // PUFFY CUMULUS (user, 2026-12-03): a real cloud is an
        // irregular cluster of puffs with soft, ragged edges and a
        // shaded base — not a flat white blob. Drawn in three
        // passes (wide faint halo, mid layer, solid core) over the
        // per-cloud lobe layout from spawn, plus a slightly darker
        // flattened base so the cloud has depth and a lit top. At
        // NIGHT the clouds are dark slate, lit only by moonlight,
        // so the night sky reads dark instead of being washed out
        // by bright white clouds — and at night they are dimmer
        // still so the stars show through the gaps.
        const isNight = todRef.current.phase === 'night'
        // ROUND 13 — the old night clouds (148,163,184 tops) were
        // so pale they washed the whole top sky band to mid
        // grey-blue, so the night sky never read dark. Real night
        // clouds are moonlit but dark: slate tops (71,85,105) over
        // near-black bases (30,41,59) — clearly visible as cloud
        // shapes against the dark sky, without lightening it.
        const col = isNight ? '71,85,105' : storm ? '71,85,105' : dark ? '226,232,255' : '255,255,255'
        const baseCol = isNight ? '30,41,59' : storm ? '51,65,85' : dark ? '203,213,225' : '226,232,240'
        const s = p.size
        const lobes = p.lobes ?? [
          { dx: 0, dy: -0.1, r: 0.22 }, { dx: -0.26, dy: -0.04, r: 0.17 },
          { dx: 0.26, dy: -0.04, r: 0.16 }, { dx: 0.1, dy: -0.16, r: 0.13 },
        ]
        const pass = (scale: number, alpha: number) => {
          // ROUND 17 — soft-sprite lobes: each puff is drawn from
          // the feathered sprite (see getPuffSprite), so overlapping
          // lobes merge into one puffy mass with no hard circular
          // seams. The old solid arcs read as a row of bubbles.
          const spr = getPuffSprite(col)
          if (!spr) return
          ctx.globalAlpha = p.alpha * alpha
          for (let li = 0; li < lobes.length; li++) {
            const l = lobes[li]
            const r = l.r * s * scale
            ctx.drawImage(spr, p.x + l.dx * s * scale - r, p.y + l.dy * s * scale - r, r * 2, r * 2)
          }
          // Flat-ish base tying the puffs together — a stretched
          // soft puff, not a hard ellipse.
          const bw = s * 0.5 * scale
          const bh = s * 0.14 * scale
          ctx.drawImage(spr, p.x - bw, p.y + s * 0.02 * scale - bh, bw * 2, bh * 2)
          ctx.globalAlpha = 1
        }
        // PHONE LIGHTENING (2026-12-04): skip the wide faint halo
        // pass on small screens — one third fewer puffs per cloud.
        if (width >= 640) pass(1.32, 0.16)
        pass(1.14, 0.38)
        pass(1, 1)
        // Shaded base: the underside of a real cloud is greyer than
        // its sunlit top — a stretched soft puff in the base colour,
        // stronger now so the cloud has real depth.
        const baseSpr = getPuffSprite(baseCol)
        if (baseSpr) {
          ctx.globalAlpha = p.alpha * 0.62
          const bw = s * 0.42
          const bh = s * 0.08
          ctx.drawImage(baseSpr, p.x - bw, p.y + s * 0.1 - bh, bw * 2, bh * 2)
          ctx.globalAlpha = 1
        }
      } else if (p.kind === 'fogbank') {
        // ROUND 17 — real fog: a bank of wide, flat, overlapping
        // soft puffs (the spawn-time lobe layout) with a slow
        // breathing alpha, drifting in the valley band above the
        // trees. The old desktop radial-gradient ellipse had a
        // smooth hard edge, and the old phone flat low-alpha ellipse
        // read as an obviously fake grey oval — both are gone. The
        // sprite path allocates nothing per frame (see
        // getPuffSprite), so it runs on phones too.
        const col = todRef.current.phase === 'night' ? '51,65,85' : dark ? '226,232,255' : '255,255,255'
        const spr = getPuffSprite(col)
        if (spr) {
          const breathe = 0.85 + 0.15 * Math.sin(t / 3000 + p.swayPhase)
          const lobes = p.lobes ?? [{ dx: 0, dy: 0, r: 0.25 }]
          const s = p.size
          ctx.globalAlpha = p.alpha * breathe
          for (const l of lobes) {
            const r = l.r * s
            // Wide flat puffs: a fog bank is far wider than tall.
            ctx.drawImage(spr, p.x + l.dx * s - r * 1.3, p.y + l.dy * s - r * 0.55, r * 2.6, r * 1.1)
          }
          ctx.globalAlpha = 1
        }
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
        // ROUND 13 — the veins were faint at 10-17px (0.07 width,
        // light-20): deeper and thicker now so they read in an
        // enlarged crop.
        ctx.strokeStyle = p.vein
        ctx.lineWidth = Math.max(1, ls * 0.09)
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
        ctx.lineWidth = Math.max(1, ls * 0.1)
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
      // ANIMATION TOGGLES (2026-12-04): parts are read per frame so
      // a toggle takes effect immediately, without re-running this
      // effect. A canvas kind whose part is OFF is neither updated
      // nor drawn (see the particle loop below); the celestial block
      // is skipped whole. When every canvas part AND both SVG parts
      // are OFF the loop idles — one final clear, then nothing is
      // painted — until a part comes back on (the loop keeps running
      // so the resume is instant and driveScene keeps serving sway /
      // clouds while either is on).
      const ap = partsRef.current
      const canvasOn = ap.particles || ap.precipitation || ap.clouds || ap.celestial
      if (canvasOn) {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
        ctx.clearRect(0, 0, width, height)
        canvasCleared = false
      } else if (!canvasCleared) {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
        ctx.clearRect(0, 0, width, height)
        canvasCleared = true
      }
      // Round 11: drive the SVG tree/cloud motion from this same rAF
      // loop (see the driver setup above) so it reaches the painted
      // frames in every browser, not just in probes.
      driveScene(now)
      if (!canvasOn) {
        // Nothing canvas-side to paint — keep the loop alive (see
        // above) and report the zeroed probe counts.
        if (canvas.dataset.particles !== '0') canvas.dataset.particles = '0'
        if (canvas.dataset.stars !== '0') canvas.dataset.stars = '0'
        raf = requestAnimationFrame(step)
        return
      }

      // DAY & NIGHT (user, 2026-12-02): the sky follows the ACTUAL
      // time of day at the admin's city (todRef — latitude +
      // longitude + date, weather.ts getTimeOfDay), NOT the UI theme.
      // Night: moon + twinkling stars, dark sky, NO sun. Day: sun
      // high, blue sky, NO moon. Sunrise: the sun sits LOW on the
      // horizon (east) with a warm orange/pink dawn glow. Sunset:
      // the sun sits LOW (west) with an orange/red dusk glow. The
      // disc is NEVER hidden by weather — under heavy weather
      // (rain/snow/thunder/fog) it shows dimmed / softened through
      // the cloud (round 11: the live check found no moon, no sun
      // and no stars at all under live rain, because the old code
      // hid them by design); in season-only mode the kind is
      // 'clear', so the disc still follows the clock. REALISM:
      // the sun/moon are real discs with shading, not just a glow.
      //
      // DISC PLACEMENT (round 14 — re-diagnosed 2026-12-03 with a
      // Playwright probe: canvas rect, elementFromPoint, card rects,
      // composited-pixel scans — NOT from layout assumptions):
      // - The canvas IS viewport-sized (1919x998), so the old
      //   "document-height canvas" theory was wrong. The real cause
      //   of the missing low suns: at (0.17w, h-70) the disc's top
      //   (y876-915) sits BEHIND the row-1 widget cards (they end
      //   ~y915) and its bottom merges with the tan autumn ground
      //   and the r166 orange halo, so only a ~65px sliver showed —
      //   a glow, not a disc. The "clear" bottom strip (y>914) is
      //   only ~84px tall: a 104px disc can never fit in it whole.
      // - On login the disc is further muted: the login hero wash
      //   (::before, opacity 0.6) and the orbs sit ABOVE the canvas
      //   and wash the orange to pale mauve-pink (zero saturated
      //   orange pixels in the login bottom band), and a pine trunk
      //   overlaps it.
      // - So EVERY disc — day, night, dawn, dusk — now rides in the
      //   MEASURED top sky band (discBand: topbar bottom to first
      //   content row, re-measured live; fallback 0.115h on login).
      //   The H1 + intro note span the full width at y82-144 but
      //   their GLYPHS sit at the right (RTL); the left/centre of
      //   the band is clear, and the x-choices (0.16-0.17w sunrise,
      //   0.40-0.45w sunset, 0.28w/0.68w day/moon) clear the glyphs
      //   in LTR too (the LTR heading is ~250px wide at the left).
      // - NARROW viewports (w < 1024): the old gy = height*0.075
      //   lands BEHIND the topbar on short viewports (at 886x800,
      //   gy=60 vs a 62px topbar). The measured band anchors the
      //   disc below the real topbar bottom at every height.
      // The glow + stars paint BEFORE the particles (atmospheric);
      // the DISC itself paints AFTER the particle loop below, so
      // drifting clouds can never hide it — the user must always
      // see the moon at night and the sun by day.
      const tod = todRef.current
      const heavy = isHeavyWeatherKind(weather.kind)
      // Round 11: the disc is NEVER hidden — under heavy weather it
      // shows dimmed (discAlpha 0.85, soft glow through cloud/rain),
      // because the spec is unconditional: night = moon + stars.
      const discAlpha = getDiscAlpha(weather.kind)
      const narrow = width < 1024
      // ROUND 17 — the scene strip top: the canvas sun/moon glow is
      // a full-viewport wash, so it used to tint the tree band too
      // (the colour wash veiling the canopies). The glow is clipped
      // to the sky above the scene — the wash sits BEHIND the trees,
      // never over them. Mirrors the CSS scene height (styles.css
      // .weather-scene: min(36vh, 300px)).
      const sceneTop = height - Math.min(height * 0.36, 300)
      // ROUND 14 — LIGHT THEME: the light sky washes pale discs
      // out (sunrise read as pale peach, the moon as pale beige
      // against the tan sky). In light theme the discs get deeper,
      // more saturated cores and stronger halos — the disc alpha
      // itself (getDiscAlpha, unit-tested) is unchanged; only the
      // colours and halo/glow strengths are boosted.
      const light = !dark
      const bandGy = discBand ? discBand.gy : height * 0.115
      const bandR = discBand ? discBand.r : 52
      let disc: { kind: 'sun' | 'moon'; x: number; y: number; r: number; dawnDusk: boolean } | null = null
      // ANIMATION TOGGLE (2026-12-04): the whole celestial block —
      // sky glow, halo, disc, rays — is skipped when 'celestial' is
      // OFF. `disc` stays null, so the disc paint after the particle
      // loop (below) is skipped too, and the stars block checks the
      // same flag.
      if (ap.celestial) {
        if (tod.phase === 'night') {
          // Moon high in the top sky band, with a cool glow.
          // The STARS paint after the particle loop below (with the
          // disc) so drifting clouds can never hide them — the
          // round-9 sky had 90 tiny dots that the big clouds
          // covered and the pale sky swallowed.
          const gx0 = narrow ? width * 0.28 : width * 0.68
          const gy0 = bandGy
          const moonR0 = Math.min(bandR, Math.max(24, Math.min(44, width * 0.023)))
          // ROUND 15 — on login the disc must clear the hero/form/
          // social panel (placeDiscClearOfRect); elsewhere this is
          // a no-op returning the same centre.
          const placed = placeDiscClearOfRect(gx0, gy0, moonR0, width, loginRects)
          const gx = placed.x
          const gy = placed.y
          const moonR = placed.r
          const mglow = ctx.createRadialGradient(gx, gy, 0, gx, gy, Math.max(width, height) * 0.4)
          mglow.addColorStop(0, `rgba(226,232,255,${(0.2 * discAlpha).toFixed(3)})`)
          mglow.addColorStop(1, 'rgba(226,232,255,0)')
          ctx.fillStyle = mglow
          // ROUND 17 — glow clipped to the sky above the scene
          // (see sceneTop): the wash must never veil the canopies.
          ctx.save()
          ctx.beginPath()
          ctx.rect(0, 0, width, sceneTop)
          ctx.clip()
          ctx.fillRect(0, 0, width, height)
          ctx.restore()
          const mhalo = ctx.createRadialGradient(gx, gy, moonR * 0.5, gx, gy, moonR * 3.4)
          mhalo.addColorStop(0, `rgba(226,232,255,${(light ? 0.62 : 0.45 * discAlpha).toFixed(3)})`)
          mhalo.addColorStop(1, 'rgba(226,232,255,0)')
          ctx.fillStyle = mhalo
          ctx.beginPath()
          ctx.arc(gx, gy, moonR * 3.4, 0, Math.PI * 2)
          ctx.fill()
          disc = { kind: 'moon', x: gx, y: gy, r: moonR, dawnDusk: false }
        } else {
          // Sun: ALL phases ride in the measured top sky band now
          // (see the placement note above) — the low bottom-strip
          // anchor is gone: no disc can ever fit whole down there.
          const dawnDusk = tod.phase === 'sunrise' || tod.phase === 'sunset'
          const gx0 = narrow
            ? tod.phase === 'sunrise' ? width * 0.16 : tod.phase === 'sunset' ? width * 0.45 : width * 0.28
            : tod.phase === 'sunrise' ? width * 0.17 : tod.phase === 'sunset' ? width * 0.4 : width * 0.68
          const gy0 = bandGy
          // ROUND 15 — on login the disc must clear the hero/form/
          // social panel (placeDiscClearOfRect); elsewhere this is
          // a no-op returning the same centre. Desktop sunset moves
          // from (0.40w, 0.115h) — inside the form card — to the
          // clear zone right of the layout.
          const sunR0 = dawnDusk
            ? Math.min(bandR, Math.max(30, Math.min(52, width * 0.027)))
            : Math.min(bandR, Math.max(34, Math.min(58, width * 0.03)))
          const placed = placeDiscClearOfRect(gx0, gy0, sunR0, width, loginRects)
          const gx = placed.x
          const gy = placed.y
          // Warm glow: yellow by day, orange at dawn, orange-red at dusk.
          // ROUND 14 — the full-canvas glow is trimmed (0.45, was
          // 0.55, and a tighter radius): the old wash tinted the
          // whole page peach and drowned the disc itself. The halo
          // stays strong so the disc still glows locally.
          const glowCol =
            tod.phase === 'sunrise' ? '251,146,60' : tod.phase === 'sunset' ? '249,115,22' : '253,224,71'
          const glow = ctx.createRadialGradient(gx, gy, 0, gx, gy, Math.max(width, height) * 0.45)
          glow.addColorStop(0, `rgba(${glowCol},${(0.45 * discAlpha).toFixed(3)})`)
          glow.addColorStop(1, `rgba(${glowCol},0)`)
          ctx.fillStyle = glow
          // ROUND 17 — glow clipped to the sky above the scene
          // (see sceneTop): the wash must never veil the canopies.
          ctx.save()
          ctx.beginPath()
          ctx.rect(0, 0, width, sceneTop)
          ctx.clip()
          ctx.fillRect(0, 0, width, height)
          ctx.restore()
          // ROUND 15 — the radius is the placed radius (r30 shrink
          // on narrow desktops); the disc object below carries it.
          const sunR = placed.r
          const halo = ctx.createRadialGradient(gx, gy, sunR * 0.4, gx, gy, sunR * 3.2)
          halo.addColorStop(0, `rgba(${glowCol},${(light ? 0.95 : 0.85 * discAlpha).toFixed(3)})`)
          halo.addColorStop(0.4, `rgba(${glowCol},${(light ? 0.5 : 0.35 * discAlpha).toFixed(3)})`)
          halo.addColorStop(1, `rgba(${glowCol},0)`)
          ctx.fillStyle = halo
          ctx.beginPath()
          ctx.arc(gx, gy, sunR * 3.2, 0, Math.PI * 2)
          ctx.fill()
          disc = { kind: 'sun', x: gx, y: gy, r: sunR, dawnDusk }
          // Slow light rays — long and bright by day, short and
          // soft at dawn/dusk (a real low sun still rays).
          {
            const rayLen = (dawnDusk ? 0.45 : 1) * Math.max(width, height)
            const rayAlpha = (dawnDusk ? 0.08 : 0.1) * discAlpha
            ctx.save()
            ctx.translate(gx, gy)
            ctx.rotate(Math.sin(now / 9000) * 0.12)
            ctx.fillStyle = `rgba(${glowCol},${rayAlpha.toFixed(3)})`
            for (let i = 0; i < 5; i++) {
              ctx.rotate((Math.PI * 2) / 5)
              ctx.beginPath()
              ctx.moveTo(0, 0)
              ctx.lineTo(rayLen, -26)
              ctx.lineTo(rayLen, 26)
              ctx.closePath()
              ctx.fill()
            }
            ctx.restore()
          }
        }
      }

      // Thunder: an occasional brief lightning flash.
      // ANIMATION TOGGLE (2026-12-04): lightning is part of
      // 'celestial' — no flash while it is OFF.
      if (ap.celestial && weather.source === 'live' && weather.kind === 'thunder') {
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

      // PROBE HOOK (2026-12-04): how many particles this frame
      // actually drew — readable as canvas data-particles (0 when the
      // owning part is OFF). Updated only when the value changes.
      let drawnParticles = 0
      for (let i = 0; i < particles.length; i++) {
        const p = particles[i]
        // ANIMATION TOGGLE (2026-12-04): a kind whose part is OFF is
        // neither updated nor drawn — toggling hides it instantly,
        // and toggling back ON shows it instantly (build() spawns
        // all kinds regardless of the toggles, see above).
        // 'cloud' -> clouds; 'leaf'/'petal'/'mote' -> particles;
        // 'flake'/'drop'/'fogbank'/'streak' -> precipitation.
        if (
          p.kind === 'cloud'
            ? !ap.clouds
            : p.kind === 'leaf' || p.kind === 'petal' || p.kind === 'mote'
              ? !ap.particles
              : !ap.precipitation
        )
          continue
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
        drawnParticles++
      }
      if (canvas.dataset.particles !== String(drawnParticles)) canvas.dataset.particles = String(drawnParticles)
      // STARS + celestial DISC paint after the particles, so drifting
      // clouds can never hide them (see the placement note above).
      // Stars: many, bright, twinkling on their own slow cycles,
      // the brightest dozen with a cross sparkle — a real night sky
      // is full of stars, not three faint dots.
      if (ap.celestial && tod.phase === 'night') {
        // Round 11: stars are NEVER hidden — under heavy weather
        // they show faint and slightly smaller (fewer/dimmer), but
        // always visible, like the disc above.
        const starBase = getStarBaseAlpha(weather.kind)
        const starScale = heavy ? 0.85 : 1
        for (const s of stars) {
          // ROUND 13 — the twinkle floor was 0.55, so half the
          // stars spent half their cycle near-invisible. Floor 0.7
          // keeps the field present at every moment.
          // ROUND 13 fix-up — floor 0.85: the deployed check still
          // read the field as faint, so no star ever dips below
          // 70% of its base brightness.
          const tw = 0.85 + 0.15 * Math.sin((now / 1000) * s.speed + s.phase)
          const a = starBase * tw
          const sx = s.x * width
          const sy = s.y * height
          const sr = s.r * starScale
          ctx.fillStyle = `rgba(226,232,255,${a.toFixed(3)})`
          ctx.beginPath()
          ctx.arc(sx, sy, sr, 0, Math.PI * 2)
          ctx.fill()
          if (s.bright) {
            // Cross sparkle on the brightest stars.
            ctx.strokeStyle = `rgba(226,232,255,${(a * 0.7).toFixed(3)})`
            ctx.lineWidth = 1
            ctx.beginPath()
            ctx.moveTo(sx - sr * 3, sy)
            ctx.lineTo(sx + sr * 3, sy)
            ctx.moveTo(sx, sy - sr * 3)
            ctx.lineTo(sx, sy + sr * 3)
            ctx.stroke()
          }
        }
      }
      // PROBE HOOK (2026-12-04): stars actually drawn this frame —
      // 0 by day, 0 while 'celestial' is OFF, else the built count
      // (220 desktop / 70 phone). Updated only when it changes.
      const drawnStars = ap.celestial && tod.phase === 'night' ? stars.length : 0
      if (canvas.dataset.stars !== String(drawnStars)) canvas.dataset.stars = String(drawnStars)
      if (disc) {
        if (disc.kind === 'moon') {
          const { x: gx, y: gy, r: moonR } = disc
          const mcore = ctx.createRadialGradient(gx - moonR * 0.3, gy - moonR * 0.3, 0, gx, gy, moonR)
          mcore.addColorStop(0, '#f8fafc')
          mcore.addColorStop(0.7, '#e2e8f0')
          // ROUND 14 — light theme: the pale edge (#cbd5e1) melted
          // into the tan sky. A deeper slate edge separates the
          // moon from a bright sky.
          mcore.addColorStop(1, light ? '#94a3b8' : '#cbd5e1')
          ctx.fillStyle = mcore
          ctx.globalAlpha = discAlpha
          ctx.beginPath()
          ctx.arc(gx, gy, moonR, 0, Math.PI * 2)
          ctx.fill()
          // ROUND 14 — light theme: a dark rim ring so the pale
          // disc never dissolves into a bright sky.
          if (light) {
            ctx.strokeStyle = 'rgba(71,85,105,0.55)'
            ctx.lineWidth = 2
            ctx.beginPath()
            ctx.arc(gx, gy, moonR - 1, 0, Math.PI * 2)
            ctx.stroke()
          }
          // Craters — a REAL moon (user, 2026-12-03): six clearly
          // visible dark craters of varied size, each with a faint
          // bright lower-right rim so they read as pits, not flat
          // dots. The round-9 craters were 0.35-alpha and 3–5px —
          // the live check saw a flat blank disc.
          const craters: Array<[number, number, number]> = [
            [-0.32, -0.18, 0.24], [0.28, 0.08, 0.2], [-0.08, 0.38, 0.17],
            [0.38, -0.32, 0.14], [-0.45, 0.3, 0.13], [0.05, -0.48, 0.12],
          ]
          for (const [cx, cy, cr] of craters) {
            ctx.fillStyle = 'rgba(100,116,139,0.6)'
            ctx.beginPath()
            ctx.arc(gx + cx * moonR, gy + cy * moonR, cr * moonR, 0, Math.PI * 2)
            ctx.fill()
            ctx.strokeStyle = 'rgba(248,250,252,0.5)'
            ctx.lineWidth = Math.max(1, moonR * 0.04)
            ctx.beginPath()
            ctx.arc(gx + cx * moonR, gy + cy * moonR, cr * moonR, Math.PI * 0.15, Math.PI * 0.6)
            ctx.stroke()
          }
          // Bright upper-left rim: the moon is a sphere lit from
          // above, not a flat disc.
          ctx.strokeStyle = 'rgba(255,255,255,0.65)'
          ctx.lineWidth = Math.max(1.2, moonR * 0.05)
          ctx.beginPath()
          ctx.arc(gx, gy, moonR * 0.96, Math.PI * 0.9, Math.PI * 1.7)
          ctx.stroke()
          ctx.globalAlpha = 1
        } else {
          const { x: gx, y: gy, r: sunR, dawnDusk } = disc
          // ROUND 14 — CENTRED gradient: the old offset centre
          // (gx-0.25r) put the disc's own centre halfway down the
          // gradient, so the canvas centre pixel read pale peach
          // (253,195,144) instead of saturated orange — the disc
          // looked washed out even in its own pixels. Centred, the
          // core is pale only at the very middle and saturated
          // orange/yellow across most of the face.
          const core = ctx.createRadialGradient(gx, gy, 0, gx, gy, sunR)
          // ROUND 13 — saturated cores: the day disc was pale cream
          // (#fef08a/#fbbf24); it must be a BIG bright saturated
          // yellow. Dawn/dusk deeper orange likewise.
          // ROUND 14 — light theme: deeper, redder stops so the
          // disc holds its saturation against a bright sky.
          if (dawnDusk) {
            core.addColorStop(0, light ? '#ffedd5' : '#fff7ed')
            core.addColorStop(0.45, light ? '#f97316' : '#fb923c')
            core.addColorStop(1, light ? '#c2410c' : '#ea580c')
          } else {
            core.addColorStop(0, light ? '#fef9c3' : '#fffde7')
            core.addColorStop(0.45, light ? '#facc15' : '#fde047')
            core.addColorStop(1, light ? '#eab308' : '#facc15')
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
    // Re-measure the disc band as the layout changes (navigation,
    // collapsing widgets) — the canvas effect does not re-run then.
    // Skipped while 'celestial' is OFF: nothing needs the band then
    // (and the 2s forced-layout reads stop too).
    const bandTimer = window.setInterval(() => {
      if (partsRef.current.celestial) measureDiscBand()
    }, 2000)
    return () => {
      stopped = true
      stop()
      window.clearInterval(bandTimer)
      window.removeEventListener('resize', resize)
      document.removeEventListener('visibilitychange', onVisibility)
      themeObserver.disconnect()
    }
  }, [season, weather])

  return (
    <>
      {/* Seasonal aurora base (styles.css .app-bg-blob, tinted per
          data-season on .app-bg). The scene paints above it.
          ANIMATION TOGGLE (2026-12-04): the blobs render only while
          the 'aurora' part is ON. The CSS rule
          html[data-anim-aurora="0"] .app-bg-blob-* hides them too,
          so the toggle holds even before this state syncs. */}
      {parts.aurora && (
        <>
          <span className="app-bg-blob app-bg-blob-1" />
          <span className="app-bg-blob app-bg-blob-2" />
          <span className="app-bg-blob app-bg-blob-3" />
        </>
      )}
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
