/**
 * Mutable per-test live shapes for the black-page sweep tests
 * (blackpage-sweep.test.tsx). The live hook is stubbed with
 * live-shapes-stub.ts, which reads from this map — so a test can serve
 * the REAL backend shapes (a bare array for /admins, {items: [...]}
 * for /whmcs/module/logs, /traffic/purchased and /actions/log) instead
 * of the canned layer's keyed objects. Unmapped paths return
 * undefined, which useLiveQuery turns into the page's fallback.
 */
export const mockShapes = new Map<string, unknown>()

export function setMockShapes(next: Record<string, unknown>): void {
  mockShapes.clear()
  for (const [path, data] of Object.entries(next)) mockShapes.set(path, data)
}
