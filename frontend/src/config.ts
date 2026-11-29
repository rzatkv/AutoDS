// AutoDS build-time config — mirrors LicenseManagerPro's config.js
// (DEMO_MODE = process.env.REACT_APP_DEMO_MODE === "true").
//
// Demo mode (VITE_DEMO_MODE=true, the gh-pages build) opens DIRECTLY
// into the app as the demo user with mock data — no login screen, no
// "Enter the demo" button (that button was removed with the round-1
// demo-login design). Normal builds keep the regular login flow.
//
// DEMO_MODE is the build-time constant (Vite inlines import.meta.env at
// build time). isDemoMode() reads the same flag at runtime, so it stays
// identical in production builds and lets tests stub the flag with
// vi.stubEnv before rendering.
export const DEMO_MODE = import.meta.env.VITE_DEMO_MODE === 'true'

export function isDemoMode(): boolean {
  return import.meta.env.VITE_DEMO_MODE === 'true'
}

/** The demo user the app auto-authenticates as in demo mode. */
export const DEMO_USER = {
  username: 'demo',
  role: 'super_admin',
  email: 'demo@autods.local',
} as const

/** Mock token used for the demo session (mock data only, no secret). */
export const DEMO_TOKEN = 'mock-token'
