import '@testing-library/jest-dom/vitest'
import { beforeEach } from 'vitest'

// Node 26 exposes a global localStorage that shadows jsdom's Storage.
// Provide a minimal standards-compatible shim so theme/token tests can run.
if (!window.localStorage) {
  const store = new Map<string, string>()
  Object.defineProperty(window, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => { store.set(key, String(value)) },
      removeItem: (key: string) => { store.delete(key) },
      clear: () => { store.clear() },
      key: (index: number) => Array.from(store.keys())[index] ?? null,
      get length() { return store.size },
    },
  })
}

beforeEach(() => {
  window.localStorage.clear()
  document.documentElement.className = ''
  delete document.documentElement.dataset.theme
  document.documentElement.lang = 'fa'
  document.documentElement.dir = 'rtl'
  window.location.hash = ''
})
