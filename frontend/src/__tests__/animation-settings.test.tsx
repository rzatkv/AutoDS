import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import App from '../App'
import { ANIMATION_PARTS } from '../animationPrefs'

// Animation settings (user, 2026-12-04): the Settings > animations
// tab renders one instant-apply checkbox per scene part (9 toggles),
// flipping one persists it to localStorage in demo/mock mode and
// publishes data-anim-<part>="0"/"1" on <html> — the contract the
// scene agent reads.
vi.mock('../live/useLiveData', () => import('./live-stub'))

vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api')>()
  return {
    ...actual,
    apiPost: vi.fn(async () => ({ data: { status: 'ok' }, source: 'mock' as const })),
    apiPut: vi.fn(async () => ({ data: { status: 'ok' }, source: 'mock' as const })),
    apiDelete: vi.fn(async () => ({ data: { status: 'ok' }, source: 'mock' as const })),
  }
})

beforeEach(() => {
  vi.clearAllMocks()
  window.localStorage.clear()
  window.localStorage.setItem('autods.token', 'test-token')
  window.localStorage.setItem('autods.user', JSON.stringify({ username: 'demo', role: 'super_admin', email: 'demo@autods.local' }))
})

function renderAuthed(route: string) {
  window.location.hash = '#/' + route
  return render(<App />)
}

describe('animation settings tab (user, 2026-12-04)', () => {
  it('renders all 9 toggles, all checked by default', async () => {
    renderAuthed('settings')
    fireEvent.click(screen.getByTestId('settings-tab-animations'))
    await waitFor(() => expect(screen.getByTestId('animation-settings-section')).toBeInTheDocument())
    for (const part of ANIMATION_PARTS) {
      const box = screen.getByTestId(`animation-${part}`) as HTMLInputElement
      expect(box.type).toBe('checkbox')
      expect(box.checked).toBe(true)
    }
    // The tab is deep-linkable and persisted like every other tab.
    expect(window.location.hash).toBe('#/settings?tab=animations')
    expect(window.localStorage.getItem('autods.settings.tab')).toBe('animations')
  })

  it('flipping a toggle persists it and publishes data-anim-* on <html>', async () => {
    renderAuthed('settings')
    fireEvent.click(screen.getByTestId('settings-tab-animations'))
    await waitFor(() => expect(screen.getByTestId('animation-settings-section')).toBeInTheDocument())
    const sway = screen.getByTestId('animation-sway') as HTMLInputElement
    fireEvent.click(sway)
    expect(sway.checked).toBe(false)
    const stored = JSON.parse(window.localStorage.getItem('autods.animation.parts') || '{}')
    expect(stored.sway).toBe(false)
    expect(stored.clouds).toBe(true)
    await waitFor(() => expect(document.documentElement.getAttribute('data-anim-sway')).toBe('0'))
    expect(document.documentElement.getAttribute('data-anim-clouds')).toBe('1')
    expect(document.documentElement.getAttribute('data-anim-loginHero')).toBe('1')
  })

  it('deep link #/settings?tab=animations opens the tab directly', async () => {
    renderAuthed('settings?tab=animations')
    await waitFor(() => expect(screen.getByTestId('animation-settings-section')).toBeInTheDocument())
    expect(screen.getByTestId('animation-sway')).toBeInTheDocument()
  })
})
