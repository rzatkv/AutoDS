import { defineConfig } from 'vite'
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
  },
})
