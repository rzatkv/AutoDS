import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Node types are not installed in this project; declare only what is used.
declare const process: { env: Record<string, string | undefined> }

export default defineConfig({
  // Demo builds use VITE_BASE=/AutoDS/ for GitHub Pages; lab keeps '/'.
  base: process.env.VITE_BASE || '/',
  plugins: [react()],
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
