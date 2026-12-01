import { defineConfig } from 'vite'
import { configDefaults } from 'vitest/config'
import react from '@vitejs/plugin-react'

// Node types are not installed in this project; declare only what is used.
declare const process: { env: Record<string, string | undefined> }

export default defineConfig({
  // Demo builds use VITE_BASE=/AutoDS/ for GitHub Pages; lab keeps '/'.
  base: process.env.VITE_BASE || '/',
  plugins: [react()],
  // Dev only: proxy /api to a local Django dev server so the real auth
  // flow (login + 2FA) can be checked in a browser without CORS issues.
  // Production/demo builds are unaffected (they use VITE_USE_MOCK).
  server: {
    proxy: {
      '/api': { target: 'http://127.0.0.1:8000', changeOrigin: true },
    },
  },
  test: {
    environment: 'jsdom',
    environmentOptions: {
      jsdom: { url: 'http://localhost/' },
    },
    globals: true,
    setupFiles: './src/test/setup.ts',
    css: false,
    // Playwright probe specs live in e2e/ and must not be collected by
    // Vitest: it tries to transform them and fails on test.beforeEach
    // ("Playwright Test did not expect test.beforeEach() to be called
    // here"). Playwright runs them via playwright.config.ts instead.
    exclude: [...configDefaults.exclude, 'e2e/**'],
  },
})
