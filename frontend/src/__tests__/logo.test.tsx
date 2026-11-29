import logoRaw from '../../public/logo.svg?raw'
import indexRaw from '../../index.html?raw'
import { describe, expect, it, vi } from 'vitest'
import { render } from '@testing-library/react'
import App from '../App'

// Live layer: stubbed like the other suites — the real hook polls
// every 5s, which would make render assertions flaky.
vi.mock('../live/useLiveData', () => import('./live-stub'))

describe('AutoDS logo (2026-11-29: replaces the plain "A" mark)', () => {
  it('is a valid vector mark: gauge arc + needle on the brand tile', () => {
    expect(logoRaw.trimStart().startsWith('<svg')).toBe(true)
    expect(logoRaw).toContain('viewBox="0 0 64 64"')
    // Brand gradient (LMP accent stops) and the gauge geometry.
    expect(logoRaw).toContain('logo-accent')
    expect(logoRaw).toContain('#c1165e')
    expect(logoRaw).toContain('#6d5df6')
    expect(logoRaw).toContain('stroke="url(#logo-accent)"')
  })

  it('is the favicon', () => {
    expect(indexRaw).toContain('rel="icon"')
    expect(indexRaw).toContain('logo.svg')
  })

  it('renders in the sidebar brand and on the login page', () => {
    window.localStorage.setItem('autods.token', 'test-token')
    window.localStorage.setItem(
      'autods.user',
      JSON.stringify({ username: 'demo', email: 'demo@autods.local', role: 'super_admin' }),
    )
    window.location.hash = '#/dashboard'
    const { unmount } = render(<App />)
    const brand = document.querySelector('.layout-brand-logo') as HTMLImageElement | null
    expect(brand).not.toBeNull()
    expect(brand?.getAttribute('src')).toContain('logo.svg')
    expect(brand?.getAttribute('alt')).toBe('AutoDS')
    // The old letter mark is gone.
    expect(document.querySelector('.layout-brand-mark')).toBeNull()
    unmount()

    window.localStorage.removeItem('autods.token')
    window.localStorage.removeItem('autods.user')
    window.location.hash = '#/login'
    render(<App />)
    expect(document.querySelector('.login-logo')).not.toBeNull()
    expect(document.querySelector('.login-hero-logo')).not.toBeNull()
    expect(document.querySelector('.login-logo')?.tagName).toBe('IMG')
    expect(document.querySelector('.login-hero-logo')?.tagName).toBe('IMG')
  })
})
