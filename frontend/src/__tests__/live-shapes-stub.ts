import { mockShapes } from './live-shapes'

/**
 * Stand-in for useLiveData() (src/live/useLiveData.ts) for the
 * black-page sweep tests: serves the shapes the test registered with
 * setMockShapes() instead of the canned layer, so the pages render
 * against the REAL backend's response shapes. Same return contract as
 * the real hook; refresh is a no-op (these tests do no mutations).
 */
export function useLiveData(path: string) {
  return {
    data: mockShapes.get(path),
    source: 'api' as const,
    lastUpdated: new Date(),
    live: false,
    refresh: () => {},
    error: null as string | null,
  }
}
