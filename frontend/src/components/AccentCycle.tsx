// The ONLY animation left in AutoDS (user, 2026-12-07): the accent
// marks' slow colour cycle. Everything else — the seasonal scene,
// aurora blobs, login orbs, hero rotation — was removed the same
// day (WeatherBackground.tsx deleted), and this component is what
// survives of it: it assigns each accent host one random slot
// ([data-accent-slot], styles.css) and runs the living-accent cycle
// that occasionally slides a mark off and lands a new one.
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
 * groups A/B/C + segmented + compact). The living-accent scheduler
 * enrolls exactly these hosts — the selector list must stay in sync
 * with the ::after rules in styles.css. */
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
  // plus a MutationObserver for hosts added later. No tick, no phase
  // changes — marks are STATIC while the cycle is off. Reduced
  // motion: no slots are assigned at all.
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

  // LIVING ACCENTS (user, 2026-12-03): a settled mark must not sit
  // frozen on a button forever — occasionally it SLIDES OFF the
  // button and falls away, and after a while a NEW mark lands on the
  // button again, at a random spot and a random time. The cycle
  // repeats at random intervals across different buttons, so the
  // buttons always look alive. The mechanism is season-agnostic (the
  // same cycle moves a snow cap, a fruit or a blossom): it animates
  // the ::after mark via host classes (styles.css
  // .accent-leaving/.accent-landing/.accent-gone) and re-rolls the
  // landing slot ([data-accent-slot], styles.css) on every landing.
  // It never covers text and never blocks clicks: the mark only ever
  // sits on the top/bottom edge bands — the same four slots the
  // static scatter uses — and the ::after stays pointer-events:none.
  // Reduced motion: the cycle never starts and the static scatter
  // stays as-is. The scatter (above) owns slot assignment; this
  // effect only tracks hosts that already HAVE a slot, enrolling
  // them lazily (the scatter may add hosts after this effect mounts).
  // SLOW (user, 2026-12-07): the first settled wait is 10–30s, so
  // the first landing never happens before ~15s (10s settled + 1.3s
  // slide-off + 4s gone, minimum); later cycles are 8–25s settled +
  // 4–12s gone. Nothing hurries.
  useEffect(() => {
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
      // widely (10-30s) and shorten 'gone' (4-12s) so marks are
      // usually visible from the start.
      states.set(host, { phase: 'settled', until: performance.now() + rand(10000, 30000), slot: Number.isNaN(slot) ? 0 : slot })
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
      // A host left mid-'gone' on unmount would otherwise show no
      // mark at all — strip every phase class so the static scatter
      // mark shows again.
      document.querySelectorAll('.accent-leaving, .accent-gone, .accent-landing').forEach((host) => {
        host.classList.remove('accent-leaving', 'accent-gone', 'accent-landing')
      })
    }
  }, [])

  return null
}

export default AccentCycle
