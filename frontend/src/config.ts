// AutoDS build-time config.
//
// Canned-data mode (VITE_CANNED_DATA unset, the gh-pages build) opens
// with the canned-data layer: the login page pre-fills the canned
// credentials and the app reads canned data instead of the backend.
// Normal builds set VITE_CANNED_DATA=false and keep the regular login
// flow against the real backend.
//
// isCannedDataMode() reads the flag at call time (not a module-level
// constant), so tests can stub the flag with vi.stubEnv before
// rendering.
export function isCannedDataMode(): boolean {
  return (import.meta.env.VITE_CANNED_DATA as string | undefined) !== 'false'
}
