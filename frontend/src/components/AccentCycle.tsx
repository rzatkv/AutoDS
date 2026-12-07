// The ONLY animation left in AutoDS (user, 2026-12-07): the accent
// marks' slow COLOUR cycle. Everything else — the seasonal scene,
// aurora blobs, login orbs, hero rotation, entrance pops, hover
// lifts, the bell ring — was removed the same day
// (WeatherBackground.tsx deleted), and this component is what
// survives of it: it assigns each accent host one random slot
// ([data-accent-slot], styles.css) and publishes the season on
// <html>. The colour cycle itself is pure CSS (styles.css
// @keyframes accent-hue on [data-accent-slot]::after): the marks
// never move, slide, scale or fade — only their colour drifts,
// very slowly, via hue-rotate. The old living-accent scheduler
// (slide-off / gone / land at a new slot, setInterval tick) was
// removed 2026-12-07 with every other animation: marks stay in
// their assigned slot.
//
// FIXED ALWAYS-ON (user, 2026-12-07 ~12:48 — the animation
// settings were removed entirely): this is NOT configurable by
// anyone. There are no animation parts, no toggles, no scope, no
// server/localStorage animation keys — this component reads no
// setting and always runs.
//
// It renders nothing. It mounts once in AppShell and needs the
// season (for the `html[data-season]` gate the accent CSS uses) as
// a prop.
//
// The marks are CSS ::after on [data-accent-slot] hosts —
// pointer-events:none, on the top/bottom edge bands only, never
// over text and never blocking clicks. Reduced motion: no slots are
// assigned at all, so no mark ever appears.
import { useEffect } from 'react'
import type { Season } from '../weather'

/** Every element that carries a seasonal accent mark (styles.css
 * groups A/B/C + segmented + compact). The selector list must stay
 * in sync with the ::after rules in styles.css. */
export const ACCENT_HOSTS =
  '.btn-primary, .btn-ghost, .btn-danger, .service-status-row-btn, .summary-box, .layout-nav-link, .layout-nav-group-btn, .layout-bottomnav-link, .layout-topbar-btn, .layout-logout-btn, .glass-card.chart-card, .profile-trigger-card, .about-hero, .about-card, .theme-picker-inline, .modal-panel, .docs-section, .empty-state, [data-testid="service-remaining-block"], .modal-close, .layout-hamburger, .widget-collapse-btn, .segmented-btn, .btn-compact'

export function AccentCycle({ season }: { season: Season }) {
  // Publish the season on <html> so the all-elements seasonal-accent
  // CSS (styles.css `html[data-season=...]`) can use it.
  useEffect(() => {
    document.documentElement.dataset.season = season
    return () => {
      delete document.documentElement.dataset.season
    }
  }, [season])

  // ACCENT SCATTER: assigns each accent host ONE random slot, once,
  // plus a MutationObserver for hosts added later. Marks are STATIC
  // in their slot — they never move; only their colour cycles, in
  // CSS (styles.css @keyframes accent-hue). Reduced motion: no
  // slots are assigned at all.
  useEffect(() => {
    const reduced =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (reduced) {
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
  }, [])

  return null
}

export default AccentCycle
