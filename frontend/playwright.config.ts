import { defineConfig } from '@playwright/test'

// Playwright probe config for the AutoDS demo (see e2e/*.probe.spec.ts).
//
// workers: 1 is deliberate, not a default: this VM has ~1.5 shared
// CPUs and ~1.5 GB free RAM, and parallel Chromium instances crash
// tabs under that memory pressure (the GAP 4 / GAP 6 probe ran 2/4
// with failures moving between runs — a tab crash, then a 30 s
// "element not stable" on the submit button — until it was run
// serially, after which it passed 4/4 repeatedly). Do not raise this
// without re-running the probe under load.
export default defineConfig({
  testDir: './e2e',
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  use: {
    baseURL: process.env.PLAYWRIGHT_BASE_URL ?? 'http://127.0.0.1:4173',
  },
})
