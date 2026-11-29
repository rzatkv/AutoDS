import manifestRaw from '../../public/manifest.webmanifest?raw'
import swSource from '../../public/sw.js?raw'
import icon192Raw from '../../public/icons/icon-192.svg?raw'
import icon512Raw from '../../public/icons/icon-512.svg?raw'
import iconMaskableRaw from '../../public/icons/icon-maskable.svg?raw'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, render, renderHook, screen, waitFor } from '@testing-library/react'
import { AppProvider } from '../context'
import { InstallButton } from '../pwa/InstallButton'
import { useInstallPrompt, type BeforeInstallPromptEvent } from '../pwa/useInstallPrompt'

// Manifest, service worker and icons are imported as raw text: the
// import itself fails if a file is missing, so these tests also prove
// the files exist. (Node fs/path types are not installed in this
// project — see vite.config.ts — so no node: imports here.)
const iconSources: Record<string, string> = {
  './icons/icon-192.svg': icon192Raw,
  './icons/icon-512.svg': icon512Raw,
  './icons/icon-maskable.svg': iconMaskableRaw,
}

/** A synthetic beforeinstallprompt event with the real prompt API. */
function makeInstallEvent() {
  const event = new Event('beforeinstallprompt') as BeforeInstallPromptEvent & {
    prompt: ReturnType<typeof vi.fn>
  }
  event.prompt = vi.fn().mockResolvedValue(undefined)
  event.userChoice = Promise.resolve({ outcome: 'accepted', platform: 'web' })
  return event
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('PWA manifest', () => {
  it('parses as JSON and has all required fields', () => {
    const manifest = JSON.parse(manifestRaw) as Record<string, unknown>
    expect(manifest.name).toBe('AutoDS')
    expect(manifest.short_name).toBe('AutoDS')
    expect(manifest.display).toBe('standalone')
    expect(typeof manifest.description).toBe('string')
    expect((manifest.description as string).length).toBeGreaterThan(0)
    expect(manifest.start_url).toBe('/AutoDS/')
    expect(manifest.scope).toBe('/AutoDS/')
    expect((manifest.start_url as string).startsWith(manifest.scope as string)).toBe(true)
    expect(manifest.theme_color).toBe('#111827')
    expect(manifest.background_color).toBe('#111827')
    expect(manifest.orientation).toBe('portrait-primary')
  })

  it('lists icons that exist on disk', () => {
    const manifest = JSON.parse(manifestRaw) as {
      icons: Array<{ src: string; sizes: string; type: string; purpose?: string }>
    }
    expect(Array.isArray(manifest.icons)).toBe(true)
    expect(manifest.icons.length).toBeGreaterThan(0)
    for (const icon of manifest.icons) {
      expect(icon.src).toBeTruthy()
      expect(icon.sizes).toBeTruthy()
      expect(icon.type).toBe('image/svg+xml')
      // The ?raw import above would fail if the file did not exist;
      // the content must be a real SVG document, not an empty file.
      const source = iconSources[icon.src]
      expect(source).toBeTruthy()
      expect(source.trimStart().startsWith('<svg')).toBe(true)
    }
    const purposes = manifest.icons.map((icon) => icon.purpose ?? 'any')
    expect(purposes).toContain('maskable')
    const sizes = manifest.icons.map((icon) => icon.sizes)
    expect(sizes).toContain('192x192')
    expect(sizes).toContain('512x512')
  })
})

describe('service worker', () => {
  it('has install/activate/fetch handlers, a versioned cache and the app shell', () => {
    const source = swSource
    expect(source).toContain('addEventListener("install"')
    expect(source).toContain('addEventListener("activate"')
    expect(source).toContain('addEventListener("fetch"')
    expect(source).toContain('autods-v1')
    expect(source).toContain('skipWaiting')
    expect(source).toContain('clients.claim')
    expect(source).toContain('"./"')
    expect(source).toContain('"./index.html"')
    expect(source).toContain('"./manifest.webmanifest"')
    // Old caches are deleted on activate.
    expect(source).toContain('caches.delete')
  })

  it('never caches API calls', () => {
    const source = swSource
    // The fetch handler bails out for /api/ paths (and for cross-origin
    // requests) before any caches.match / cache.put can run.
    expect(source).toContain('/api/')
    expect(source).toContain('self.location.origin')
    expect(source).toContain('request.method !== "GET"')
  })
})

describe('useInstallPrompt', () => {
  it('is not installable until beforeinstallprompt fires', () => {
    const { result } = renderHook(() => useInstallPrompt())
    expect(result.current.installable).toBe(false)
  })

  it('becomes installable on beforeinstallprompt and prompts on demand', async () => {
    const { result } = renderHook(() => useInstallPrompt())
    const event = makeInstallEvent()
    act(() => {
      window.dispatchEvent(event)
    })
    expect(result.current.installable).toBe(true)
    await act(async () => {
      await result.current.promptInstall()
    })
    expect(event.prompt).toHaveBeenCalledTimes(1)
    expect(result.current.installable).toBe(false)
  })

  it('dismiss hides the prompt without calling prompt()', () => {
    const { result } = renderHook(() => useInstallPrompt())
    const event = makeInstallEvent()
    act(() => {
      window.dispatchEvent(event)
    })
    expect(result.current.installable).toBe(true)
    act(() => {
      result.current.dismiss()
    })
    expect(result.current.installable).toBe(false)
    expect(event.prompt).not.toHaveBeenCalled()
  })
})

describe('InstallButton', () => {
  it('renders nothing when not installable, then the button once prompted', async () => {
    render(
      <AppProvider>
        <InstallButton />
      </AppProvider>,
    )
    expect(screen.queryByTestId('install-button')).not.toBeInTheDocument()
    const event = makeInstallEvent()
    act(() => {
      window.dispatchEvent(event)
    })
    const button = await screen.findByTestId('install-button')
    expect(button).toHaveTextContent('نصب برنامه')
    act(() => {
      button.click()
    })
    await waitFor(() =>
      expect(screen.queryByTestId('install-button')).not.toBeInTheDocument(),
    )
    expect(event.prompt).toHaveBeenCalledTimes(1)
  })
})
